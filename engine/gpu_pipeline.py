"""wgpu GPU device/adapter setup, shader compiler with diagnostics, render target allocator, and AAA pipeline."""

from __future__ import annotations

import math
import struct
from dataclasses import dataclass, field
import numpy as np
import wgpu

from .math3d import build_csm_matrices
from .mesh import PackedMesh, VERTEX_STRIDE, radial_ocean_clipmap
from .paths import resolve_asset

FALLBACK_PBR_WGSL = """
struct Scene {
    view_proj: mat4x4<f32>,
    prev_view_proj: mat4x4<f32>,
    inv_view_proj: mat4x4<f32>,
    eye: vec4f,
    sun: vec4f,
    weather: vec4f,
    sky_info: vec4f,
    csm_splits: vec4f,
    csm_mats: array<mat4x4<f32>, 3>,
}
struct Model {
    transform: mat4x4<f32>,
    prev_transform: mat4x4<f32>,
    tint: vec4f,
    surface: vec4f,
    maps: vec4f,
}
@group(0) @binding(0) var<uniform> scene: Scene;
@group(1) @binding(0) var<uniform> model: Model;
@group(1) @binding(1) var repeat_sampler: sampler;
@group(1) @binding(2) var albedo: texture_2d<f32>;

struct VOut { @builtin(position) pos: vec4f, @location(0) norm: vec3f, @location(1) uv: vec2f, @location(2) col: vec3f }
struct FOut { @location(0) hdr: vec4f, @location(1) vel: vec2f }

@vertex fn vertex(@location(0) p: vec3f, @location(1) n: vec3f, @location(2) uv: vec2f, @location(3) c: vec3f) -> VOut {
    let w = model.transform * vec4f(p, 1.0);
    return VOut(scene.view_proj * w, (model.transform * vec4f(n, 0.0)).xyz, uv, c);
}
@fragment fn shade(v: VOut) -> FOut {
    let tex = textureSample(albedo, repeat_sampler, v.uv);
    let ndl = max(dot(normalize(v.norm), normalize(scene.sun.xyz)), 0.15);
    let lit = tex.rgb * model.tint.rgb * v.col * (0.35 + ndl * 0.85);
    return FOut(vec4f(lit, 1.0), vec2f(0.0));
}
"""

SHADOW_WGSL = """
struct ShadowUniform { view_proj: mat4x4<f32> }
struct ModelUniform { transform: mat4x4<f32> }
@group(0) @binding(0) var<uniform> light: ShadowUniform;
@group(1) @binding(0) var<uniform> model: ModelUniform;
@vertex fn shadow_vs(@location(0) position: vec3f, @location(1) _n: vec3f, @location(2) _uv: vec2f, @location(3) _c: vec3f) -> @builtin(position) vec4f {
    return light.view_proj * model.transform * vec4f(position, 1.0);
}
"""

REQUIRED_SHADERS = [
    "sky_sol62.wgsl",
    "clouds.wgsl",
    "god_rays.wgsl",
    "fft_ocean.wgsl",
    "wake_sim.wgsl",
    "water_surface.wgsl",
    "grass_cull.wgsl",
    "grass_render.wgsl",
    "surface_pbr.wgsl",
    "radiance_cascades.wgsl",
    "taa.wgsl",
    "auto_exposure.wgsl",
    "bloom.wgsl",
    "color_grade.wgsl",
]


@dataclass
class GPUMeshHandle:
    vertex_buffer: wgpu.GPUBuffer
    index_buffer: wgpu.GPUBuffer
    index_count: int
    uniform_buffer: wgpu.GPUBuffer
    bind_group: wgpu.GPUBindGroup
    albedo_tex: wgpu.GPUTexture
    albedo_view: wgpu.GPUTextureView
    tint: tuple[float, float, float, float]
    roughness: float
    metalness: float
    clearcoat: float
    alpha_cutoff: float
    normal_strength: float
    orm_strength: float
    emissive: float
    transform: np.ndarray = field(default_factory=lambda: np.eye(4, dtype=np.float32))
    prev_transform: np.ndarray = field(default_factory=lambda: np.eye(4, dtype=np.float32))


class GPUPipeline:
    """Vulkan-primary (DX12/OpenGL fallback) wgpu renderer with multi-pass AAA post pipeline."""

    def __init__(self, canvas=None, width: int = 1280, height: int = 720, pro_mode: bool = False) -> None:
        self.width = max(64, int(width))
        self.height = max(64, int(height))
        self.pro_mode = bool(pro_mode)
        self.shader_diagnostics: dict[str, str] = {}
        self.shader_modules: dict[str, wgpu.GPUShaderModule] = {}

        # Request Vulkan primary via high-performance adapter; wgpu-py handles DX12/OpenGL fallback automatically
        self.adapter = wgpu.gpu.request_adapter_sync(power_preference="high-performance")
        info = self.adapter.info
        backend = str(info.get("backend_type", "Vulkan")).capitalize()
        device_name = str(info.get("device") or info.get("description") or "High-Performance GPU")
        self.backend_label = f"{backend} — {device_name}"

        self.device = self.adapter.request_device_sync()
        self.queue = self.device.queue
        self.canvas = canvas
        self.context = None
        self.swapchain_format = wgpu.TextureFormat.bgra8unorm_srgb
        if canvas is not None:
            self.context = canvas.get_context("wgpu")
            prefs_fmt = self.context.get_preferred_format(self.adapter)
            self.swapchain_format = prefs_fmt
            self._configure_context()

        self._create_samplers_and_defaults()
        self._compile_all_shaders()
        self._allocate_render_targets()
        self._build_pipelines()
        self._init_ocean_clipmap()
        self._init_grass_geometry()
        self.prev_view_proj = np.eye(4, dtype=np.float32)
        self.prev_wake_center = (0.0, 0.0)
        self.grass_count = 0
        self.grass_span_m = 1800.0
        self.frame_index = 0

    def _configure_context(self) -> None:
        if self.context is None:
            return
        present_mode = "immediate" if self.pro_mode else "fifo"
        try:
            self.context.configure(
                device=self.device,
                format=self.swapchain_format,
                present_mode=present_mode,
            )
        except Exception:
            self.context.configure(device=self.device, format=self.swapchain_format)

    def set_pro_mode(self, enabled: bool) -> None:
        if self.pro_mode != enabled:
            self.pro_mode = bool(enabled)
            self._configure_context()
            self._allocate_render_targets()

    def resize(self, width: int, height: int) -> None:
        w, h = max(64, int(width)), max(64, int(height))
        if w == self.width and h == self.height:
            return
        self.width, self.height = w, h
        self._configure_context()
        self._allocate_screen_targets()

    def _compile_all_shaders(self) -> None:
        for name in REQUIRED_SHADERS:
            path = resolve_asset("shaders", name)
            try:
                source = path.read_text(encoding="utf-8")
                mod = self.device.create_shader_module(code=source, label=name)
                self.shader_modules[name] = mod
                self.shader_diagnostics[name] = "OK"
            except Exception as exc:
                self.shader_diagnostics[name] = f"Error: {exc}"
                print(f"[WGSL Diagnostic] {name}: {exc}")
        self.fallback_pbr_module = self.device.create_shader_module(code=FALLBACK_PBR_WGSL, label="fallback_pbr")
        self.shadow_module = self.device.create_shader_module(code=SHADOW_WGSL, label="shadow_csm")

    def _create_samplers_and_defaults(self) -> None:
        self.grass_mask_sampler = self.device.create_sampler()
        self.linear_repeat = self.device.create_sampler(
            mag_filter="linear", min_filter="linear", mipmap_filter="linear",
            address_mode_u="repeat", address_mode_v="repeat",
        )
        self.linear_clamp = self.device.create_sampler(
            mag_filter="linear", min_filter="linear", mipmap_filter="linear",
            address_mode_u="clamp-to-edge", address_mode_v="clamp-to-edge",
        )
        self.shadow_sampler = self.device.create_sampler(
            mag_filter="linear", min_filter="linear", compare="less-equal",
            address_mode_u="clamp-to-edge", address_mode_v="clamp-to-edge",
        )
        self.white_tex = self._upload_rgba_texture(b"\xff\xff\xff\xff", 1, 1, srgb=True)
        self.flat_norm_tex = self._upload_rgba_texture(b"\x80\x80\xff\xff", 1, 1, srgb=False)
        self.default_orm_tex = self._upload_rgba_texture(b"\xff\x80\x10\xff", 1, 1, srgb=False)
        self.white_view = self.white_tex.create_view()
        self.flat_norm_view = self.flat_norm_tex.create_view()
        self.default_orm_view = self.default_orm_tex.create_view()

        # Uniform & storage buffers
        self.scene_uniform_buf = self.device.create_buffer(
            size=512, usage=wgpu.BufferUsage.UNIFORM | wgpu.BufferUsage.COPY_DST
        )
        self.sky_uniform_buf = self.device.create_buffer(
            size=256, usage=wgpu.BufferUsage.UNIFORM | wgpu.BufferUsage.COPY_DST
        )
        self.cloud_uniform_buf = self.device.create_buffer(
            size=128, usage=wgpu.BufferUsage.UNIFORM | wgpu.BufferUsage.COPY_DST
        )
        self.ocean_uniform_buf = self.device.create_buffer(
            size=64, usage=wgpu.BufferUsage.UNIFORM | wgpu.BufferUsage.COPY_DST
        )
        self.water_uniform_buf = self.device.create_buffer(
            size=256, usage=wgpu.BufferUsage.UNIFORM | wgpu.BufferUsage.COPY_DST
        )
        self.gi_uniform_buf = self.device.create_buffer(
            size=128, usage=wgpu.BufferUsage.UNIFORM | wgpu.BufferUsage.COPY_DST
        )
        self.taa_uniform_buf = self.device.create_buffer(
            size=32, usage=wgpu.BufferUsage.UNIFORM | wgpu.BufferUsage.COPY_DST
        )
        self.exposure_uniform_buf = self.device.create_buffer(
            size=64, usage=wgpu.BufferUsage.UNIFORM | wgpu.BufferUsage.COPY_DST
        )
        self.bloom_uniform_buf = self.device.create_buffer(
            size=32, usage=wgpu.BufferUsage.UNIFORM | wgpu.BufferUsage.COPY_DST
        )
        self.god_rays_uniform_buf = self.device.create_buffer(
            size=32, usage=wgpu.BufferUsage.UNIFORM | wgpu.BufferUsage.COPY_DST
        )
        self.grade_uniform_buf = self.device.create_buffer(
            size=32, usage=wgpu.BufferUsage.UNIFORM | wgpu.BufferUsage.COPY_DST
        )
        self.histogram_buf = self.device.create_buffer(
            size=256 * 4, usage=wgpu.BufferUsage.STORAGE | wgpu.BufferUsage.COPY_DST
        )
        self.exposure_out_buf = self.device.create_buffer(
            size=16, usage=wgpu.BufferUsage.STORAGE | wgpu.BufferUsage.COPY_DST
        )
        self.queue.write_buffer(self.exposure_out_buf, 0, np.array([1.25, 0.0, 0.0, 0.0], dtype=np.float32).tobytes())
        self.csm_uniform_bufs = [
            self.device.create_buffer(size=64, usage=wgpu.BufferUsage.UNIFORM | wgpu.BufferUsage.COPY_DST)
            for _ in range(3)
        ]
        # Wake simulation buffers
        self.wake_uniform_buf = self.device.create_buffer(
            size=64, usage=wgpu.BufferUsage.UNIFORM | wgpu.BufferUsage.COPY_DST
        )
        self.wake_emitter_buf = self.device.create_buffer(
            size=128, usage=wgpu.BufferUsage.STORAGE | wgpu.BufferUsage.COPY_DST
        )
        # GPU compute grass buffers & default exclusion mask
        self.grass_cull_uniform_buf = self.device.create_buffer(
            size=128, usage=wgpu.BufferUsage.UNIFORM | wgpu.BufferUsage.COPY_DST
        )
        self.grass_scene_uniform_buf = self.device.create_buffer(
            size=128, usage=wgpu.BufferUsage.UNIFORM | wgpu.BufferUsage.COPY_DST
        )
        self.grass_indirect_buf = self.device.create_buffer(
            size=20, usage=wgpu.BufferUsage.STORAGE | wgpu.BufferUsage.INDIRECT | wgpu.BufferUsage.COPY_DST
        )
        self.grass_candidate_buf = self.device.create_buffer(
            size=32, usage=wgpu.BufferUsage.STORAGE | wgpu.BufferUsage.COPY_DST
        )
        self.grass_visible_buf = self.device.create_buffer(
            size=32 * 65536, usage=wgpu.BufferUsage.STORAGE | wgpu.BufferUsage.COPY_DST
        )
        self.grass_mask_tex = self.device.create_texture(
            size=(1, 1, 1), format=wgpu.TextureFormat.r32float,
            usage=wgpu.TextureUsage.TEXTURE_BINDING | wgpu.TextureUsage.COPY_DST,
        )
        self.queue.write_texture(
            {"texture": self.grass_mask_tex},
            np.array([0.0], dtype=np.float32).tobytes(),
            {"bytes_per_row": 4, "rows_per_image": 1},
            (1, 1, 1),
        )
        self.grass_mask_view = self.grass_mask_tex.create_view()

    def _upload_rgba_texture(self, data: bytes, w: int, h: int, srgb: bool = True) -> wgpu.GPUTexture:
        fmt = wgpu.TextureFormat.rgba8unorm_srgb if srgb else wgpu.TextureFormat.rgba8unorm
        tex = self.device.create_texture(
            size=(w, h, 1),
            format=fmt,
            usage=wgpu.TextureUsage.TEXTURE_BINDING | wgpu.TextureUsage.COPY_DST,
        )
        self.queue.write_texture(
            {"texture": tex},
            data,
            {"bytes_per_row": w * 4, "rows_per_image": h},
            (w, h, 1),
        )
        return tex

    def _allocate_render_targets(self) -> None:
        self._allocate_screen_targets()
        shadow_res = 4096 if self.pro_mode else 2048
        self.shadow_res = shadow_res
        self.shadow_tex = self.device.create_texture(
            size=(shadow_res, shadow_res, 3),
            format=wgpu.TextureFormat.depth32float,
            usage=wgpu.TextureUsage.RENDER_ATTACHMENT | wgpu.TextureUsage.TEXTURE_BINDING,
        )
        self.shadow_array_view = self.shadow_tex.create_view(dimension="2d-array", array_layer_count=3)
        self.shadow_layer_views = [
            self.shadow_tex.create_view(dimension="2d", base_array_layer=i, array_layer_count=1)
            for i in range(3)
        ]

        # Sky environment lookup texture (planar/equirectangular for PBR clearcoat + ocean)
        self.env_sky_tex = self.device.create_texture(
            size=(512, 256, 1),
            format=wgpu.TextureFormat.rgba16float,
            usage=wgpu.TextureUsage.RENDER_ATTACHMENT | wgpu.TextureUsage.TEXTURE_BINDING,
        )
        self.env_sky_view = self.env_sky_tex.create_view()

        # 4-Cascade JONSWAP FFT Ocean textures (256x256 Balanced / 512x512 4K Ultra)
        ores = 512 if self.pro_mode else 256
        self.ocean_res = ores
        self.ocean_disp_texs = [
            self.device.create_texture(
                size=(ores, ores, 1),
                format=wgpu.TextureFormat.rgba16float,
                usage=wgpu.TextureUsage.STORAGE_BINDING | wgpu.TextureUsage.TEXTURE_BINDING,
            )
            for _ in range(4)
        ]
        self.ocean_grad_texs = [
            self.device.create_texture(
                size=(ores, ores, 1),
                format=wgpu.TextureFormat.rgba16float,
                usage=wgpu.TextureUsage.STORAGE_BINDING | wgpu.TextureUsage.TEXTURE_BINDING,
            )
            for _ in range(4)
        ]
        self.ocean_h0_texs = [
            self.device.create_texture(
                size=(ores, ores, 1),
                format=wgpu.TextureFormat.rgba32float,
                usage=wgpu.TextureUsage.STORAGE_BINDING | wgpu.TextureUsage.TEXTURE_BINDING,
            )
            for _ in range(4)
        ]
        self.ocean_ping = self.device.create_texture(
            size=(ores, ores, 1),
            format=wgpu.TextureFormat.rgba32float,
            usage=wgpu.TextureUsage.STORAGE_BINDING | wgpu.TextureUsage.TEXTURE_BINDING,
        )
        self.ocean_pong = self.device.create_texture(
            size=(ores, ores, 1),
            format=wgpu.TextureFormat.rgba32float,
            usage=wgpu.TextureUsage.STORAGE_BINDING | wgpu.TextureUsage.TEXTURE_BINDING,
        )
        # 512x512 Wake Ping-Pong textures
        self.wake_texs = [
            self.device.create_texture(
                size=(512, 512, 1),
                format=wgpu.TextureFormat.rgba16float,
                usage=wgpu.TextureUsage.STORAGE_BINDING | wgpu.TextureUsage.TEXTURE_BINDING,
            )
            for _ in range(3)
        ]

    def _allocate_screen_targets(self) -> None:
        w, h = self.width, self.height
        self.hdr_tex = self.device.create_texture(
            size=(w, h, 1),
            format=wgpu.TextureFormat.rgba16float,
            usage=wgpu.TextureUsage.RENDER_ATTACHMENT | wgpu.TextureUsage.TEXTURE_BINDING,
        )
        self.hdr_view = self.hdr_tex.create_view()

        self.depth_tex = self.device.create_texture(
            size=(w, h, 1),
            format=wgpu.TextureFormat.depth32float,
            usage=wgpu.TextureUsage.RENDER_ATTACHMENT | wgpu.TextureUsage.TEXTURE_BINDING,
        )
        self.depth_view = self.depth_tex.create_view()

        self.vel_tex = self.device.create_texture(
            size=(w, h, 1),
            format=wgpu.TextureFormat.rg16float,
            usage=wgpu.TextureUsage.RENDER_ATTACHMENT | wgpu.TextureUsage.TEXTURE_BINDING,
        )
        self.vel_view = self.vel_tex.create_view()

        self.gi_tex = self.device.create_texture(
            size=(w, h, 1),
            format=wgpu.TextureFormat.rgba16float,
            usage=wgpu.TextureUsage.RENDER_ATTACHMENT | wgpu.TextureUsage.TEXTURE_BINDING,
        )
        self.gi_view = self.gi_tex.create_view()

        self.taa_texs = [
            self.device.create_texture(
                size=(w, h, 1),
                format=wgpu.TextureFormat.rgba16float,
                usage=wgpu.TextureUsage.RENDER_ATTACHMENT | wgpu.TextureUsage.TEXTURE_BINDING,
            )
            for _ in range(2)
        ]
        self.taa_views = [t.create_view() for t in self.taa_texs]

        # 0.5x Balanced / 1.0x Ultra Clouds
        cw = w if self.pro_mode else max(64, w // 2)
        ch = h if self.pro_mode else max(64, h // 2)
        self.cloud_texs = [
            self.device.create_texture(
                size=(cw, ch, 1),
                format=wgpu.TextureFormat.rgba16float,
                usage=wgpu.TextureUsage.RENDER_ATTACHMENT | wgpu.TextureUsage.TEXTURE_BINDING,
            )
            for _ in range(2)
        ]
        self.cloud_views = [t.create_view() for t in self.cloud_texs]

        # 0.25x Volumetric God Rays
        gw, gh = max(32, w // 4), max(32, h // 4)
        self.god_rays_tex = self.device.create_texture(
            size=(gw, gh, 1),
            format=wgpu.TextureFormat.rgba16float,
            usage=wgpu.TextureUsage.RENDER_ATTACHMENT | wgpu.TextureUsage.TEXTURE_BINDING,
        )
        self.god_rays_view = self.god_rays_tex.create_view()

        # 6-Mip Dual-Filtering Bloom Chain
        self.bloom_mips = []
        bw, bh = max(16, w // 2), max(16, h // 2)
        for _ in range(6):
            tex = self.device.create_texture(
                size=(bw, bh, 1),
                format=wgpu.TextureFormat.rgba16float,
                usage=wgpu.TextureUsage.RENDER_ATTACHMENT | wgpu.TextureUsage.TEXTURE_BINDING,
            )
            self.bloom_mips.append((tex, tex.create_view(), bw, bh))
            bw, bh = max(4, bw // 2), max(4, bh // 2)

        # Offscreen capture target for headless smoke-test
        self.offscreen_out_tex = self.device.create_texture(
            size=(w, h, 1),
            format=self.swapchain_format,
            usage=wgpu.TextureUsage.RENDER_ATTACHMENT | wgpu.TextureUsage.COPY_SRC,
        )
        self.offscreen_out_view = self.offscreen_out_tex.create_view()

    def _build_pipelines(self) -> None:
        vbuf_layout = [
            {
                "array_stride": VERTEX_STRIDE,
                "step_mode": "vertex",
                "attributes": [
                    {"format": "float32x3", "offset": 0, "shader_location": 0},
                    {"format": "float32x3", "offset": 12, "shader_location": 1},
                    {"format": "float32x2", "offset": 24, "shader_location": 2},
                    {"format": "float32x3", "offset": 32, "shader_location": 3},
                ],
            }
        ]

        # 1. PBR Surface Pipeline (with fallback PBR binding if primary fails)
        pbr_mod = self.shader_modules.get("surface_pbr.wgsl", self.fallback_pbr_module)
        self.pbr_scene_bgl = self.device.create_bind_group_layout(entries=[
            {"binding": 0, "visibility": wgpu.ShaderStage.VERTEX | wgpu.ShaderStage.FRAGMENT, "buffer": {"type": "uniform"}},
            {"binding": 1, "visibility": wgpu.ShaderStage.FRAGMENT, "texture": {"sample_type": "depth", "view_dimension": "2d-array"}},
            {"binding": 2, "visibility": wgpu.ShaderStage.FRAGMENT, "sampler": {"type": "comparison"}},
            {"binding": 3, "visibility": wgpu.ShaderStage.FRAGMENT, "texture": {"sample_type": "float"}},
            {"binding": 4, "visibility": wgpu.ShaderStage.FRAGMENT, "sampler": {"type": "filtering"}},
        ])
        self.pbr_model_bgl = self.device.create_bind_group_layout(entries=[
            {"binding": 0, "visibility": wgpu.ShaderStage.VERTEX | wgpu.ShaderStage.FRAGMENT, "buffer": {"type": "uniform"}},
            {"binding": 1, "visibility": wgpu.ShaderStage.FRAGMENT, "sampler": {"type": "filtering"}},
            {"binding": 2, "visibility": wgpu.ShaderStage.FRAGMENT, "texture": {"sample_type": "float"}},
            {"binding": 3, "visibility": wgpu.ShaderStage.FRAGMENT, "texture": {"sample_type": "float"}},
            {"binding": 4, "visibility": wgpu.ShaderStage.FRAGMENT, "texture": {"sample_type": "float"}},
        ])
        pbr_layout = self.device.create_pipeline_layout(bind_group_layouts=[self.pbr_scene_bgl, self.pbr_model_bgl])
        try:
            self.pbr_pipeline = self.device.create_render_pipeline(
                layout=pbr_layout,
                vertex={"module": pbr_mod, "entry_point": "vertex", "buffers": vbuf_layout},
                fragment={
                    "module": pbr_mod,
                    "entry_point": "shade",
                    "targets": [
                        {"format": wgpu.TextureFormat.rgba16float},
                        {"format": wgpu.TextureFormat.rg16float},
                    ],
                },
                depth_stencil={"format": wgpu.TextureFormat.depth32float, "depth_write_enabled": True, "depth_compare": "less"},
                primitive={"topology": "triangle-list", "cull_mode": "none"},
            )
        except Exception as exc:
            self.shader_diagnostics["surface_pbr.wgsl"] = f"Pipeline fallback: {exc}"
            self.pbr_pipeline = self.device.create_render_pipeline(
                layout=pbr_layout,
                vertex={"module": self.fallback_pbr_module, "entry_point": "vertex", "buffers": vbuf_layout},
                fragment={
                    "module": self.fallback_pbr_module,
                    "entry_point": "shade",
                    "targets": [
                        {"format": wgpu.TextureFormat.rgba16float},
                        {"format": wgpu.TextureFormat.rg16float},
                    ],
                },
                depth_stencil={"format": wgpu.TextureFormat.depth32float, "depth_write_enabled": True, "depth_compare": "less"},
                primitive={"topology": "triangle-list", "cull_mode": "none"},
            )

        # 2. Shadow CSM Pipeline
        self.shadow_light_bgl = self.device.create_bind_group_layout(entries=[
            {"binding": 0, "visibility": wgpu.ShaderStage.VERTEX, "buffer": {"type": "uniform"}},
        ])
        self.shadow_model_bgl = self.device.create_bind_group_layout(entries=[
            {"binding": 0, "visibility": wgpu.ShaderStage.VERTEX, "buffer": {"type": "uniform"}},
        ])
        self.shadow_pipeline = self.device.create_render_pipeline(
            layout=self.device.create_pipeline_layout(bind_group_layouts=[self.shadow_light_bgl, self.shadow_model_bgl]),
            vertex={"module": self.shadow_module, "entry_point": "shadow_vs", "buffers": vbuf_layout},
            depth_stencil={"format": wgpu.TextureFormat.depth32float, "depth_write_enabled": True, "depth_compare": "less"},
            primitive={"topology": "triangle-list", "cull_mode": "none"},
        )

        # 3. Sky Sol 6.2 Pipeline
        sky_mod = self.shader_modules["sky_sol62.wgsl"]
        self.sky_bgl = self.device.create_bind_group_layout(entries=[
            {"binding": 0, "visibility": wgpu.ShaderStage.VERTEX | wgpu.ShaderStage.FRAGMENT, "buffer": {"type": "uniform"}},
        ])
        self.sky_pipeline = self.device.create_render_pipeline(
            layout=self.device.create_pipeline_layout(bind_group_layouts=[self.sky_bgl]),
            vertex={"module": sky_mod, "entry_point": "sky_vertex"},
            fragment={"module": sky_mod, "entry_point": "sky_shade", "targets": [{"format": wgpu.TextureFormat.rgba16float}]},
            depth_stencil={"format": wgpu.TextureFormat.depth32float, "depth_write_enabled": False, "depth_compare": "less-equal"},
        )
        self.sky_env_pipeline = self.device.create_render_pipeline(
            layout=self.device.create_pipeline_layout(bind_group_layouts=[self.sky_bgl]),
            vertex={"module": sky_mod, "entry_point": "sky_vertex"},
            fragment={"module": sky_mod, "entry_point": "sky_shade", "targets": [{"format": wgpu.TextureFormat.rgba16float}]},
        )

        # 4. Water Surface Pipeline
        water_mod = self.shader_modules["water_surface.wgsl"]
        water_entries = [
            {"binding": 0, "visibility": wgpu.ShaderStage.VERTEX | wgpu.ShaderStage.FRAGMENT, "buffer": {"type": "uniform"}},
            {"binding": 1, "visibility": wgpu.ShaderStage.VERTEX | wgpu.ShaderStage.FRAGMENT, "sampler": {"type": "filtering"}},
            {"binding": 2, "visibility": wgpu.ShaderStage.VERTEX | wgpu.ShaderStage.FRAGMENT, "sampler": {"type": "filtering"}},
        ]
        for b in range(3, 15):
            water_entries.append({
                "binding": b,
                "visibility": wgpu.ShaderStage.VERTEX | wgpu.ShaderStage.FRAGMENT,
                "texture": {"sample_type": "float"},
            })
        self.water_bgl = self.device.create_bind_group_layout(entries=water_entries)
        self.water_pipeline = self.device.create_render_pipeline(
            layout=self.device.create_pipeline_layout(bind_group_layouts=[self.water_bgl]),
            vertex={
                "module": water_mod,
                "entry_point": "vertex",
                "buffers": [{"array_stride": 8, "step_mode": "vertex", "attributes": [{"format": "float32x2", "offset": 0, "shader_location": 0}]}],
            },
            fragment={"module": water_mod, "entry_point": "shade", "targets": [{"format": wgpu.TextureFormat.rgba16float}]},
            depth_stencil={"format": wgpu.TextureFormat.depth32float, "depth_write_enabled": True, "depth_compare": "less"},
            primitive={"topology": "triangle-list", "cull_mode": "none"},
        )

        # 5. Volumetric Clouds Pipeline + Composite Pipeline
        cloud_mod = self.shader_modules["clouds.wgsl"]
        self.cloud_bgl = self.device.create_bind_group_layout(entries=[
            {"binding": 0, "visibility": wgpu.ShaderStage.VERTEX | wgpu.ShaderStage.FRAGMENT, "buffer": {"type": "uniform"}},
            {"binding": 1, "visibility": wgpu.ShaderStage.FRAGMENT, "texture": {"sample_type": "float"}},
            {"binding": 2, "visibility": wgpu.ShaderStage.FRAGMENT, "sampler": {"type": "filtering"}},
        ])
        cloud_layout = self.device.create_pipeline_layout(bind_group_layouts=[self.cloud_bgl])
        self.cloud_pipeline = self.device.create_render_pipeline(
            layout=cloud_layout,
            vertex={"module": cloud_mod, "entry_point": "vertex"},
            fragment={"module": cloud_mod, "entry_point": "shade", "targets": [{"format": wgpu.TextureFormat.rgba16float}]},
        )
        self.cloud_composite_pipeline = self.device.create_render_pipeline(
            layout=cloud_layout,
            vertex={"module": cloud_mod, "entry_point": "vertex"},
            fragment={
                "module": cloud_mod,
                "entry_point": "composite_clouds",
                "targets": [{
                    "format": wgpu.TextureFormat.rgba16float,
                    "blend": {
                        "color": {"src_factor": "one", "dst_factor": "src-alpha", "operation": "add"},
                        "alpha": {"src_factor": "zero", "dst_factor": "one", "operation": "add"},
                    },
                }],
            },
        )

        # 6. Radiance Cascades GI Pipeline
        gi_mod = self.shader_modules["radiance_cascades.wgsl"]
        self.gi_bgl = self.device.create_bind_group_layout(entries=[
            {"binding": 0, "visibility": wgpu.ShaderStage.FRAGMENT, "buffer": {"type": "uniform"}},
            {"binding": 1, "visibility": wgpu.ShaderStage.FRAGMENT, "texture": {"sample_type": "float"}},
            {"binding": 2, "visibility": wgpu.ShaderStage.FRAGMENT, "texture": {"sample_type": "depth"}},
            {"binding": 3, "visibility": wgpu.ShaderStage.FRAGMENT, "sampler": {"type": "filtering"}},
        ])
        self.gi_pipeline = self.device.create_render_pipeline(
            layout=self.device.create_pipeline_layout(bind_group_layouts=[self.gi_bgl]),
            vertex={"module": gi_mod, "entry_point": "vertex"},
            fragment={"module": gi_mod, "entry_point": "shade", "targets": [{"format": wgpu.TextureFormat.rgba16float}]},
        )

        # 7. TAA Pipeline
        taa_mod = self.shader_modules["taa.wgsl"]
        self.taa_bgl = self.device.create_bind_group_layout(entries=[
            {"binding": 0, "visibility": wgpu.ShaderStage.FRAGMENT, "buffer": {"type": "uniform"}},
            {"binding": 1, "visibility": wgpu.ShaderStage.FRAGMENT, "texture": {"sample_type": "float"}},
            {"binding": 2, "visibility": wgpu.ShaderStage.FRAGMENT, "texture": {"sample_type": "float"}},
            {"binding": 3, "visibility": wgpu.ShaderStage.FRAGMENT, "texture": {"sample_type": "float"}},
            {"binding": 4, "visibility": wgpu.ShaderStage.FRAGMENT, "sampler": {"type": "filtering"}},
        ])
        self.taa_pipeline = self.device.create_render_pipeline(
            layout=self.device.create_pipeline_layout(bind_group_layouts=[self.taa_bgl]),
            vertex={"module": taa_mod, "entry_point": "vertex"},
            fragment={"module": taa_mod, "entry_point": "shade", "targets": [{"format": wgpu.TextureFormat.rgba16float}]},
        )

        # 8. Auto Exposure Compute Pipelines
        exp_mod = self.shader_modules["auto_exposure.wgsl"]
        self.exp_bgl = self.device.create_bind_group_layout(entries=[
            {"binding": 0, "visibility": wgpu.ShaderStage.COMPUTE, "buffer": {"type": "uniform"}},
            {"binding": 1, "visibility": wgpu.ShaderStage.COMPUTE, "texture": {"sample_type": "float"}},
            {"binding": 2, "visibility": wgpu.ShaderStage.COMPUTE, "buffer": {"type": "storage"}},
            {"binding": 3, "visibility": wgpu.ShaderStage.COMPUTE, "buffer": {"type": "storage"}},
        ])
        exp_layout = self.device.create_pipeline_layout(bind_group_layouts=[self.exp_bgl])
        self.exp_hist_pipeline = self.device.create_compute_pipeline(layout=exp_layout, compute={"module": exp_mod, "entry_point": "build_histogram"})
        self.exp_avg_pipeline = self.device.create_compute_pipeline(layout=exp_layout, compute={"module": exp_mod, "entry_point": "average_exposure"})

        # 9. Bloom & God Rays Pipelines
        bloom_mod = self.shader_modules["bloom.wgsl"]
        self.bloom_bgl = self.device.create_bind_group_layout(entries=[
            {"binding": 0, "visibility": wgpu.ShaderStage.FRAGMENT, "buffer": {"type": "uniform"}},
            {"binding": 1, "visibility": wgpu.ShaderStage.FRAGMENT, "texture": {"sample_type": "float"}},
            {"binding": 2, "visibility": wgpu.ShaderStage.FRAGMENT, "sampler": {"type": "filtering"}},
        ])
        bloom_layout = self.device.create_pipeline_layout(bind_group_layouts=[self.bloom_bgl])
        self.bloom_prefilter_pipeline = self.device.create_render_pipeline(
            layout=bloom_layout,
            vertex={"module": bloom_mod, "entry_point": "vertex"},
            fragment={"module": bloom_mod, "entry_point": "downsample_prefilter", "targets": [{"format": wgpu.TextureFormat.rgba16float}]},
        )
        self.bloom_down_pipeline = self.device.create_render_pipeline(
            layout=bloom_layout,
            vertex={"module": bloom_mod, "entry_point": "vertex"},
            fragment={"module": bloom_mod, "entry_point": "downsample", "targets": [{"format": wgpu.TextureFormat.rgba16float}]},
        )
        self.bloom_up_pipeline = self.device.create_render_pipeline(
            layout=bloom_layout,
            vertex={"module": bloom_mod, "entry_point": "vertex"},
            fragment={"module": bloom_mod, "entry_point": "upsample", "targets": [{"format": wgpu.TextureFormat.rgba16float}]},
        )

        ray_mod = self.shader_modules["god_rays.wgsl"]
        self.ray_bgl = self.device.create_bind_group_layout(entries=[
            {"binding": 0, "visibility": wgpu.ShaderStage.FRAGMENT, "buffer": {"type": "uniform"}},
            {"binding": 1, "visibility": wgpu.ShaderStage.FRAGMENT, "texture": {"sample_type": "depth"}},
            {"binding": 2, "visibility": wgpu.ShaderStage.FRAGMENT, "sampler": {"type": "filtering"}},
        ])
        self.ray_pipeline = self.device.create_render_pipeline(
            layout=self.device.create_pipeline_layout(bind_group_layouts=[self.ray_bgl]),
            vertex={"module": ray_mod, "entry_point": "vertex"},
            fragment={"module": ray_mod, "entry_point": "shade", "targets": [{"format": wgpu.TextureFormat.rgba16float}]},
        )

        # 10. GTA 6 Final Color Grade Pipeline (single-pass sRGB control)
        grade_mod = self.shader_modules["color_grade.wgsl"]
        self.grade_bgl = self.device.create_bind_group_layout(entries=[
            {"binding": 0, "visibility": wgpu.ShaderStage.FRAGMENT, "buffer": {"type": "uniform"}},
            {"binding": 1, "visibility": wgpu.ShaderStage.FRAGMENT, "texture": {"sample_type": "float"}},
            {"binding": 2, "visibility": wgpu.ShaderStage.FRAGMENT, "texture": {"sample_type": "float"}},
            {"binding": 3, "visibility": wgpu.ShaderStage.FRAGMENT, "texture": {"sample_type": "float"}},
            {"binding": 4, "visibility": wgpu.ShaderStage.FRAGMENT, "sampler": {"type": "filtering"}},
            {"binding": 5, "visibility": wgpu.ShaderStage.FRAGMENT, "buffer": {"type": "read-only-storage"}},
        ])
        needs_manual_srgb = "srgb" not in str(self.swapchain_format).lower()
        self.grade_pipeline = self.device.create_render_pipeline(
            layout=self.device.create_pipeline_layout(bind_group_layouts=[self.grade_bgl]),
            vertex={"module": grade_mod, "entry_point": "vertex"},
            fragment={
                "module": grade_mod,
                "entry_point": "fragment",
                "constants": {"gamma_encode": 1.0 if needs_manual_srgb else 0.0},
                "targets": [{"format": self.swapchain_format}],
            },
        )

        # 11. FFT Ocean Compute Pipelines
        fft_mod = self.shader_modules["fft_ocean.wgsl"]
        self.fft_bgl = self.device.create_bind_group_layout(entries=[
            {"binding": 0, "visibility": wgpu.ShaderStage.COMPUTE, "buffer": {"type": "uniform"}},
            {"binding": 1, "visibility": wgpu.ShaderStage.COMPUTE, "texture": {"sample_type": "unfilterable-float"}},
            {"binding": 2, "visibility": wgpu.ShaderStage.COMPUTE, "texture": {"sample_type": "unfilterable-float"}},
            {"binding": 3, "visibility": wgpu.ShaderStage.COMPUTE, "storage_texture": {"access": "write-only", "format": "rgba32float"}},
            {"binding": 4, "visibility": wgpu.ShaderStage.COMPUTE, "storage_texture": {"access": "write-only", "format": "rgba16float"}},
            {"binding": 5, "visibility": wgpu.ShaderStage.COMPUTE, "storage_texture": {"access": "write-only", "format": "rgba16float"}},
        ])
        fft_layout = self.device.create_pipeline_layout(bind_group_layouts=[self.fft_bgl])
        self.fft_init_pipe = self.device.create_compute_pipeline(layout=fft_layout, compute={"module": fft_mod, "entry_point": "init_spectrum"})
        self.fft_evolve_pipe = self.device.create_compute_pipeline(layout=fft_layout, compute={"module": fft_mod, "entry_point": "time_evolve"})
        self.fft_butterfly_pipe = self.device.create_compute_pipeline(layout=fft_layout, compute={"module": fft_mod, "entry_point": "fft_butterfly"})
        self.fft_assemble_pipe = self.device.create_compute_pipeline(layout=fft_layout, compute={"module": fft_mod, "entry_point": "assemble_ocean"})

        # 12. Wake & Rotor-Wash Compute Pipeline
        wake_mod = self.shader_modules["wake_sim.wgsl"]
        self.wake_bgl = self.device.create_bind_group_layout(entries=[
            {"binding": 0, "visibility": wgpu.ShaderStage.COMPUTE, "buffer": {"type": "uniform"}},
            {"binding": 1, "visibility": wgpu.ShaderStage.COMPUTE, "buffer": {"type": "read-only-storage"}},
            {"binding": 2, "visibility": wgpu.ShaderStage.COMPUTE, "texture": {"sample_type": "float"}},
            {"binding": 3, "visibility": wgpu.ShaderStage.COMPUTE, "texture": {"sample_type": "float"}},
            {"binding": 4, "visibility": wgpu.ShaderStage.COMPUTE, "storage_texture": {"access": "write-only", "format": "rgba16float"}},
        ])
        self.wake_pipeline = self.device.create_compute_pipeline(
            layout=self.device.create_pipeline_layout(bind_group_layouts=[self.wake_bgl]),
            compute={"module": wake_mod, "entry_point": "simulate_wake"},
        )

        # 13. GPU Compute Grass Culler + Cubic-Bezier Render Pipeline
        gcull_mod = self.shader_modules["grass_cull.wgsl"]
        self.grass_cull_bgl = self.device.create_bind_group_layout(entries=[
            {"binding": 0, "visibility": wgpu.ShaderStage.COMPUTE, "buffer": {"type": "uniform"}},
            {"binding": 1, "visibility": wgpu.ShaderStage.COMPUTE, "texture": {"sample_type": "unfilterable-float"}},
            {"binding": 2, "visibility": wgpu.ShaderStage.COMPUTE, "sampler": {"type": "non-filtering"}},
            {"binding": 3, "visibility": wgpu.ShaderStage.COMPUTE, "buffer": {"type": "read-only-storage"}},
            {"binding": 4, "visibility": wgpu.ShaderStage.COMPUTE, "buffer": {"type": "storage"}},
            {"binding": 5, "visibility": wgpu.ShaderStage.COMPUTE, "buffer": {"type": "storage"}},
        ])
        self.grass_cull_pipeline = self.device.create_compute_pipeline(
            layout=self.device.create_pipeline_layout(bind_group_layouts=[self.grass_cull_bgl]),
            compute={"module": gcull_mod, "entry_point": "cull_grass"},
        )

        grender_mod = self.shader_modules["grass_render.wgsl"]
        self.grass_render_bgl = self.device.create_bind_group_layout(entries=[
            {"binding": 0, "visibility": wgpu.ShaderStage.VERTEX | wgpu.ShaderStage.FRAGMENT, "buffer": {"type": "uniform"}},
            {"binding": 1, "visibility": wgpu.ShaderStage.VERTEX, "buffer": {"type": "read-only-storage"}},
        ])
        self.grass_render_pipeline = self.device.create_render_pipeline(
            layout=self.device.create_pipeline_layout(bind_group_layouts=[self.grass_render_bgl]),
            vertex={
                "module": grender_mod,
                "entry_point": "vertex",
                "buffers": [{"array_stride": 8, "step_mode": "vertex", "attributes": [{"format": "float32x2", "offset": 0, "shader_location": 0}]}],
            },
            fragment={"module": grender_mod, "entry_point": "shade", "targets": [{"format": wgpu.TextureFormat.rgba16float}]},
            depth_stencil={"format": wgpu.TextureFormat.depth32float, "depth_write_enabled": True, "depth_compare": "less"},
            primitive={"topology": "triangle-list", "cull_mode": "none"},
        )

    def _init_ocean_clipmap(self) -> None:
        verts, indices = radial_ocean_clipmap(rings=112, sectors=220, max_radius=18000.0)
        self.ocean_vbuf = self.device.create_buffer_with_data(data=verts.tobytes(), usage=wgpu.BufferUsage.VERTEX)
        self.ocean_ibuf = self.device.create_buffer_with_data(data=indices.tobytes(), usage=wgpu.BufferUsage.INDEX)
        self.ocean_index_count = len(indices)

    def _init_grass_geometry(self) -> None:
        segs = 5
        verts = []
        indices = []
        for s in range(segs + 1):
            t = s / float(segs)
            verts.append([-1.0, t])
            verts.append([1.0, t])
        for s in range(segs):
            i0 = s * 2
            indices.extend([i0, i0 + 1, i0 + 2, i0 + 1, i0 + 3, i0 + 2])
        self.grass_vbuf = self.device.create_buffer_with_data(
            data=np.asarray(verts, dtype=np.float32).tobytes(), usage=wgpu.BufferUsage.VERTEX
        )
        self.grass_ibuf = self.device.create_buffer_with_data(
            data=np.asarray(indices, dtype=np.uint32).tobytes(), usage=wgpu.BufferUsage.INDEX
        )
        self.grass_blade_index_count = len(indices)

    def set_grass_field(self, exclusion_mask: np.ndarray, span_m: float, candidates: np.ndarray) -> None:
        """Upload 256x256 exclusion mask and candidate grass blades for GPU compute culling."""
        self.grass_span_m = float(span_m)
        mres = int(exclusion_mask.shape[0])
        self.grass_mask_tex = self.device.create_texture(
            size=(mres, mres, 1),
            format=wgpu.TextureFormat.r32float,
            usage=wgpu.TextureUsage.TEXTURE_BINDING | wgpu.TextureUsage.COPY_DST,
        )
        self.queue.write_texture(
            {"texture": self.grass_mask_tex},
            np.ascontiguousarray(exclusion_mask, dtype=np.float32).tobytes(),
            {"bytes_per_row": mres * 4, "rows_per_image": mres},
            (mres, mres, 1),
        )
        self.grass_mask_view = self.grass_mask_tex.create_view()
        self.grass_count = int(len(candidates))
        if self.grass_count > 0:
            raw = np.ascontiguousarray(candidates, dtype=np.float32).tobytes()
            self.grass_candidate_buf = self.device.create_buffer_with_data(
                data=raw, usage=wgpu.BufferUsage.STORAGE | wgpu.BufferUsage.COPY_DST
            )
            self.grass_visible_buf = self.device.create_buffer(
                size=max(32, len(raw)), usage=wgpu.BufferUsage.STORAGE | wgpu.BufferUsage.COPY_DST
            )

    def upload_mesh(self, mesh: PackedMesh) -> GPUMeshHandle:
        vbuf = self.device.create_buffer_with_data(data=mesh.vertices.tobytes(), usage=wgpu.BufferUsage.VERTEX)
        ibuf = self.device.create_buffer_with_data(data=mesh.indices.tobytes(), usage=wgpu.BufferUsage.INDEX)
        ubuf = self.device.create_buffer(size=256, usage=wgpu.BufferUsage.UNIFORM | wgpu.BufferUsage.COPY_DST)
        if mesh.albedo_rgba is not None:
            tex = self._upload_rgba_texture(mesh.albedo_rgba, mesh.albedo_size[0], mesh.albedo_size[1], srgb=True)
            view = tex.create_view()
        else:
            tex, view = self.white_tex, self.white_view

        bg = self.device.create_bind_group(
            layout=self.pbr_model_bgl,
            entries=[
                {"binding": 0, "resource": {"buffer": ubuf, "offset": 0, "size": 256}},
                {"binding": 1, "resource": self.linear_repeat},
                {"binding": 2, "resource": view},
                {"binding": 3, "resource": self.flat_norm_view},
                {"binding": 4, "resource": self.default_orm_view},
            ],
        )
        return GPUMeshHandle(
            vertex_buffer=vbuf,
            index_buffer=ibuf,
            index_count=int(len(mesh.indices)),
            uniform_buffer=ubuf,
            bind_group=bg,
            albedo_tex=tex,
            albedo_view=view,
            tint=mesh.tint,
            roughness=mesh.roughness,
            metalness=mesh.metalness,
            clearcoat=mesh.clearcoat,
            alpha_cutoff=mesh.alpha_cutoff,
            normal_strength=mesh.normal_strength,
            orm_strength=mesh.orm_strength,
            emissive=mesh.emissive,
        )

    def _run_ocean_fft_cascades(self, time_sec: float, wind_speed: float, swell_morph: float) -> None:
        scales = (250.0, 65.0, 14.0, 1.8)
        n = self.ocean_res
        groups = max(1, (n + 15) // 16)
        log2_n = int(math.log2(n))
        enc = self.device.create_command_encoder()
        for c_idx, scale in enumerate(scales):
            h0_view = self.ocean_h0_texs[c_idx].create_view()
            ping_view = self.ocean_ping.create_view()
            pong_view = self.ocean_pong.create_view()
            disp_view = self.ocean_disp_texs[c_idx].create_view()
            grad_view = self.ocean_grad_texs[c_idx].create_view()

            # Initialize JONSWAP spectrum on first frame or parameter shift
            if self.frame_index == 0 or (self.frame_index % 60 == 0):
                u = struct.pack("<fIffffffIIII", scale, n, wind_speed, 0.82, 0.57, 1.35, time_sec, swell_morph, c_idx, 0, 0, 0)
                self.queue.write_buffer(self.ocean_uniform_buf, 0, u)
                bg = self.device.create_bind_group(
                    layout=self.fft_bgl,
                    entries=[
                        {"binding": 0, "resource": {"buffer": self.ocean_uniform_buf, "offset": 0, "size": 48}},
                        {"binding": 1, "resource": ping_view},
                        {"binding": 2, "resource": ping_view},
                        {"binding": 3, "resource": h0_view},
                        {"binding": 4, "resource": disp_view},
                        {"binding": 5, "resource": grad_view},
                    ],
                )
                cp = enc.begin_compute_pass()
                cp.set_pipeline(self.fft_init_pipe)
                cp.set_bind_group(0, bg)
                cp.dispatch_workgroups(groups, groups, 1)
                cp.end()

            # Time evolve into ping
            u_ev = struct.pack("<fIffffffIIII", scale, n, wind_speed, 0.82, 0.57, 1.35, time_sec, swell_morph, c_idx, 0, 0, 0)
            self.queue.write_buffer(self.ocean_uniform_buf, 0, u_ev)
            bg_ev = self.device.create_bind_group(
                layout=self.fft_bgl,
                entries=[
                    {"binding": 0, "resource": {"buffer": self.ocean_uniform_buf, "offset": 0, "size": 48}},
                    {"binding": 1, "resource": h0_view},
                    {"binding": 2, "resource": h0_view},
                    {"binding": 3, "resource": ping_view},
                    {"binding": 4, "resource": disp_view},
                    {"binding": 5, "resource": grad_view},
                ],
            )
            cp = enc.begin_compute_pass()
            cp.set_pipeline(self.fft_evolve_pipe)
            cp.set_bind_group(0, bg_ev)
            cp.dispatch_workgroups(groups, groups, 1)
            cp.end()

            # Butterfly passes
            src_is_ping = True
            for horiz in (1, 0):
                for step in range(log2_n):
                    u_bt = struct.pack("<fIffffffIIII", scale, n, wind_speed, 0.82, 0.57, 1.35, time_sec, swell_morph, c_idx, step, horiz, 0)
                    self.queue.write_buffer(self.ocean_uniform_buf, 0, u_bt)
                    in_v = ping_view if src_is_ping else pong_view
                    out_v = pong_view if src_is_ping else ping_view
                    bg_bt = self.device.create_bind_group(
                        layout=self.fft_bgl,
                        entries=[
                            {"binding": 0, "resource": {"buffer": self.ocean_uniform_buf, "offset": 0, "size": 48}},
                            {"binding": 1, "resource": h0_view},
                            {"binding": 2, "resource": in_v},
                            {"binding": 3, "resource": out_v},
                            {"binding": 4, "resource": disp_view},
                            {"binding": 5, "resource": grad_view},
                        ],
                    )
                    cp = enc.begin_compute_pass()
                    cp.set_pipeline(self.fft_butterfly_pipe)
                    cp.set_bind_group(0, bg_bt)
                    cp.dispatch_workgroups(groups, groups, 1)
                    cp.end()
                    src_is_ping = not src_is_ping

            final_v = ping_view if src_is_ping else pong_view
            bg_as = self.device.create_bind_group(
                layout=self.fft_bgl,
                entries=[
                    {"binding": 0, "resource": {"buffer": self.ocean_uniform_buf, "offset": 0, "size": 48}},
                    {"binding": 1, "resource": h0_view},
                    {"binding": 2, "resource": final_v},
                    {"binding": 3, "resource": pong_view if src_is_ping else ping_view},
                    {"binding": 4, "resource": disp_view},
                    {"binding": 5, "resource": grad_view},
                ],
            )
            cp = enc.begin_compute_pass()
            cp.set_pipeline(self.fft_assemble_pipe)
            cp.set_bind_group(0, bg_as)
            cp.dispatch_workgroups(groups, groups, 1)
            cp.end()
        self.queue.submit([enc.finish()])

    def render_frame(
        self,
        meshes: list[GPUMeshHandle],
        eye: np.ndarray,
        view_proj: np.ndarray,
        inv_view_proj: np.ndarray,
        sun_dir: np.ndarray,
        time_sec: float,
        prefs,
        origin_xz: tuple[float, float] = (0.0, 0.0),
        water_level: float = 0.0,
        player_pos: tuple[float, float, float] = (0.0, 0.0, 0.0),
        player_vel: tuple[float, float] = (0.0, 0.0),
        wash_radius: float = 4.5,
        imgui_callback=None,
    ) -> None:
        sun_elev = float(sun_dir[1])
        sun_lux = 6.5 if sun_elev > 0.25 else max(0.35, 4.8 * max(sun_elev + 0.15, 0.05))
        csm_mats = build_csm_matrices(eye, sun_dir)

        # Write scene uniform (416 bytes)
        scene_buf = bytearray(512)
        struct.pack_into("<16f", scene_buf, 0, *view_proj.T.reshape(-1))
        struct.pack_into("<16f", scene_buf, 64, *self.prev_view_proj.T.reshape(-1))
        struct.pack_into("<16f", scene_buf, 128, *inv_view_proj.T.reshape(-1))
        struct.pack_into("<4f", scene_buf, 192, float(eye[0]), float(eye[1]), float(eye[2]), float(time_sec))
        struct.pack_into("<4f", scene_buf, 208, float(sun_dir[0]), float(sun_dir[1]), float(sun_dir[2]), float(sun_lux))
        struct.pack_into("<4f", scene_buf, 224, float(time_sec), float(prefs.cloud_coverage * 0.5), 0.0, 0.0)
        struct.pack_into("<4f", scene_buf, 240, 0.231, 0.659, 1.0, 2.1)  # #3ba8ff * 2.1
        struct.pack_into("<4f", scene_buf, 256, 45.0, 220.0, 1100.0, 1.0 if prefs.gta6_pop_enabled else 0.0)
        for ci, m in enumerate(csm_mats):
            struct.pack_into("<16f", scene_buf, 272 + ci * 64, *m.reshape(-1))
        self.queue.write_buffer(self.scene_uniform_buf, 0, bytes(scene_buf))

        # Write sky uniform
        sky_buf = bytearray(256)
        struct.pack_into("<16f", sky_buf, 0, *view_proj.T.reshape(-1))
        struct.pack_into("<16f", sky_buf, 64, *inv_view_proj.T.reshape(-1))
        struct.pack_into("<4f", sky_buf, 128, float(eye[0]), float(eye[1]), float(eye[2]), float(time_sec))
        struct.pack_into("<4f", sky_buf, 144, float(sun_dir[0]), float(sun_dir[1]), float(sun_dir[2]), float(sun_lux))
        struct.pack_into("<4f", sky_buf, 160, float(prefs.wind_speed), float(prefs.cloud_coverage), float(prefs.water_clarity), float(prefs.swell_morph))
        self.queue.write_buffer(self.sky_uniform_buf, 0, bytes(sky_buf))

        # Write volumetric cloud uniform
        cloud_buf = bytearray(128)
        struct.pack_into("<16f", cloud_buf, 0, *inv_view_proj.T.reshape(-1))
        struct.pack_into("<4f", cloud_buf, 64, float(eye[0]), float(eye[1]), float(eye[2]), float(time_sec))
        struct.pack_into("<4f", cloud_buf, 80, float(sun_dir[0]), float(sun_dir[1]), float(sun_dir[2]), float(sun_lux))
        struct.pack_into("<4f", cloud_buf, 96, float(prefs.wind_speed), float(prefs.cloud_coverage), float(self.frame_index), 1.0 if self.pro_mode else 0.0)
        self.queue.write_buffer(self.cloud_uniform_buf, 0, bytes(cloud_buf))

        # 4-Cascade Ocean FFT Compute
        self._run_ocean_fft_cascades(time_sec, prefs.wind_speed, prefs.swell_morph)

        # Wake & rotor-wash ping-pong parameters
        wake_center = (float(eye[0]), float(eye[2]))
        speed_mag = math.hypot(player_vel[0], player_vel[1])
        is_disturbing = float(player_pos[1]) < water_level + 18.0
        wake_strength = (0.06 + min(speed_mag, 45.0) * 0.015) if is_disturbing else 0.0
        wake_foam = min(1.0, wake_strength * 1.4)
        self.queue.write_buffer(
            self.wake_uniform_buf,
            0,
            struct.pack(
                "<fffffffI",
                wake_center[0], wake_center[1],
                self.prev_wake_center[0], self.prev_wake_center[1],
                160.0, 1.0 / 60.0, 0.992, 1 if wake_strength > 0.0 else 0,
            ),
        )
        self.queue.write_buffer(
            self.wake_emitter_buf,
            0,
            struct.pack("<8f", float(player_pos[0]), float(player_pos[2]), float(player_vel[0]), float(player_vel[1]), max(2.2, wash_radius), wake_strength, wake_foam, 0.0),
        )
        self.prev_wake_center = wake_center

        # GPU Grass cull + render uniforms
        if self.grass_count > 0:
            max_grass_dist = 200.0 if self.pro_mode else 85.0
            half_span = self.grass_span_m * 0.5
            gcull_u = struct.pack(
                "<16f4f4f4f4I",
                *view_proj.T.reshape(-1),
                float(eye[0]), float(eye[1]), float(eye[2]), max_grass_dist,
                -half_span, -half_span, 1.0 / max(self.grass_span_m, 1.0), 1.0 / max(self.grass_span_m, 1.0),
                0.0, 0.0, 0.0, 0.0,
                96, self.grass_blade_index_count, self.grass_count, 1 if self.pro_mode else 0,
            )
            self.queue.write_buffer(self.grass_cull_uniform_buf, 0, gcull_u)
            self.queue.write_buffer(
                self.grass_indirect_buf, 0, struct.pack("<IIIiI", self.grass_blade_index_count, 0, 0, 0, 0)
            )
            gscene_u = struct.pack(
                "<16f4f4f4f4f",
                *view_proj.T.reshape(-1),
                float(eye[0]), float(eye[1]), float(eye[2]), float(time_sec),
                float(sun_dir[0]), float(sun_dir[1]), float(sun_dir[2]), float(sun_lux),
                float(prefs.wind_speed), float(prefs.cloud_coverage), max_grass_dist, 7.0 if self.pro_mode else 5.0,
                float(player_pos[0]), float(player_pos[1]), float(player_pos[2]), float(wash_radius),
            )
            self.queue.write_buffer(self.grass_scene_uniform_buf, 0, gscene_u)

        # Write per-mesh uniforms
        for m in meshes:
            mbuf = bytearray(256)
            struct.pack_into("<16f", mbuf, 0, *m.transform.T.reshape(-1))
            struct.pack_into("<16f", mbuf, 64, *m.prev_transform.T.reshape(-1))
            struct.pack_into("<4f", mbuf, 128, *m.tint)
            struct.pack_into("<4f", mbuf, 144, m.roughness, m.metalness, m.clearcoat, m.alpha_cutoff)
            struct.pack_into("<4f", mbuf, 160, m.normal_strength, m.orm_strength, 0.0, m.emissive)
            self.queue.write_buffer(m.uniform_buffer, 0, bytes(mbuf))
            m.prev_transform = m.transform.copy()

        enc = self.device.create_command_encoder()

        # Pass 0: Wake Simulation & GPU Grass Compute Culling
        w_prev = self.wake_texs[(self.frame_index) % 3].create_view()
        w_curr = self.wake_texs[(self.frame_index + 1) % 3].create_view()
        w_next_tex = self.wake_texs[(self.frame_index + 2) % 3]
        w_next = w_next_tex.create_view()
        wake_bg = self.device.create_bind_group(
            layout=self.wake_bgl,
            entries=[
                {"binding": 0, "resource": {"buffer": self.wake_uniform_buf, "offset": 0, "size": 32}},
                {"binding": 1, "resource": {"buffer": self.wake_emitter_buf, "offset": 0, "size": 128}},
                {"binding": 2, "resource": w_prev},
                {"binding": 3, "resource": w_curr},
                {"binding": 4, "resource": w_next},
            ],
        )
        wcp = enc.begin_compute_pass()
        wcp.set_pipeline(self.wake_pipeline)
        wcp.set_bind_group(0, wake_bg)
        wcp.dispatch_workgroups(32, 32, 1)
        if self.grass_count > 0:
            gc_bg = self.device.create_bind_group(
                layout=self.grass_cull_bgl,
                entries=[
                    {"binding": 0, "resource": {"buffer": self.grass_cull_uniform_buf, "offset": 0, "size": 128}},
                    {"binding": 1, "resource": self.grass_mask_view},
                    {"binding": 2, "resource": self.grass_mask_sampler},
                    {"binding": 3, "resource": {"buffer": self.grass_candidate_buf, "offset": 0, "size": self.grass_count * 32}},
                    {"binding": 4, "resource": {"buffer": self.grass_visible_buf, "offset": 0, "size": self.grass_count * 32}},
                    {"binding": 5, "resource": {"buffer": self.grass_indirect_buf, "offset": 0, "size": 20}},
                ],
            )
            wcp.set_pipeline(self.grass_cull_pipeline)
            wcp.set_bind_group(0, gc_bg)
            wcp.dispatch_workgroups((self.grass_count + 63) // 64, 1, 1)
        wcp.end()

        # Pass 1: 3-Cascade CSM Shadow Depth Maps
        for ci, c_mat in enumerate(csm_mats):
            self.queue.write_buffer(self.csm_uniform_bufs[ci], 0, c_mat.tobytes())
            rp = enc.begin_render_pass(
                color_attachments=[],
                depth_stencil_attachment={
                    "view": self.shadow_layer_views[ci],
                    "depth_clear_value": 1.0,
                    "depth_load_op": "clear",
                    "depth_store_op": "store",
                },
            )
            rp.set_pipeline(self.shadow_pipeline)
            bg0 = self.device.create_bind_group(layout=self.shadow_light_bgl, entries=[{"binding": 0, "resource": {"buffer": self.csm_uniform_bufs[ci], "offset": 0, "size": 64}}])
            rp.set_bind_group(0, bg0)
            for m in meshes:
                bg1 = self.device.create_bind_group(layout=self.shadow_model_bgl, entries=[{"binding": 0, "resource": {"buffer": m.uniform_buffer, "offset": 0, "size": 64}}])
                rp.set_bind_group(1, bg1)
                rp.set_vertex_buffer(0, m.vertex_buffer)
                rp.set_index_buffer(m.index_buffer, wgpu.IndexFormat.uint32)
                rp.draw_indexed(m.index_count, 1, 0, 0, 0)
            rp.end()

        # Pass 1b: Procedural Sky Environment Texture + Sky Backdrop
        sky_bg = self.device.create_bind_group(layout=self.sky_bgl, entries=[{"binding": 0, "resource": {"buffer": self.sky_uniform_buf, "offset": 0, "size": 176}}])
        env_rp = enc.begin_render_pass(
            color_attachments=[{"view": self.env_sky_view, "load_op": "clear", "store_op": "store", "clear_value": (0.2, 0.5, 0.9, 1.0)}],
        )
        env_rp.set_pipeline(self.sky_env_pipeline)
        env_rp.set_bind_group(0, sky_bg)
        env_rp.draw(3, 1, 0, 0)
        env_rp.end()

        # Pass 1c: Volumetric Clouds (raymarch + temporal reprojection)
        c_curr_idx = self.frame_index % 2
        c_prev_idx = 1 - c_curr_idx
        cloud_bg = self.device.create_bind_group(
            layout=self.cloud_bgl,
            entries=[
                {"binding": 0, "resource": {"buffer": self.cloud_uniform_buf, "offset": 0, "size": 112}},
                {"binding": 1, "resource": self.cloud_views[c_prev_idx]},
                {"binding": 2, "resource": self.linear_clamp},
            ],
        )
        crp = enc.begin_render_pass(color_attachments=[{"view": self.cloud_views[c_curr_idx], "load_op": "clear", "store_op": "store"}])
        crp.set_pipeline(self.cloud_pipeline)
        crp.set_bind_group(0, cloud_bg)
        crp.draw(3, 1, 0, 0)
        crp.end()

        # Render Sol 6.2 Sky + Volumetric Clouds into hdr_view before opaque terrain/vehicles
        sky_bg_rp = enc.begin_render_pass(color_attachments=[{"view": self.hdr_view, "load_op": "clear", "store_op": "store"}])
        sky_bg_rp.set_pipeline(self.sky_env_pipeline)
        sky_bg_rp.set_bind_group(0, sky_bg)
        sky_bg_rp.draw(3, 1, 0, 0)
        cloud_comp_bg = self.device.create_bind_group(
            layout=self.cloud_bgl,
            entries=[
                {"binding": 0, "resource": {"buffer": self.cloud_uniform_buf, "offset": 0, "size": 112}},
                {"binding": 1, "resource": self.cloud_views[c_curr_idx]},
                {"binding": 2, "resource": self.linear_clamp},
            ],
        )
        sky_bg_rp.set_pipeline(self.cloud_composite_pipeline)
        sky_bg_rp.set_bind_group(0, cloud_comp_bg)
        sky_bg_rp.draw(3, 1, 0, 0)
        sky_bg_rp.end()

        # Pass 2: Main Linear HDR + Hardware Depth32Float + Velocity MRT
        pbr_scene_bg = self.device.create_bind_group(
            layout=self.pbr_scene_bgl,
            entries=[
                {"binding": 0, "resource": {"buffer": self.scene_uniform_buf, "offset": 0, "size": 464}},
                {"binding": 1, "resource": self.shadow_array_view},
                {"binding": 2, "resource": self.shadow_sampler},
                {"binding": 3, "resource": self.env_sky_view},
                {"binding": 4, "resource": self.linear_clamp},
            ],
        )
        main_rp = enc.begin_render_pass(
            color_attachments=[
                {"view": self.hdr_view, "load_op": "load", "store_op": "store"},
                {"view": self.vel_view, "load_op": "clear", "store_op": "store", "clear_value": (0.0, 0.0, 0.0, 0.0)},
            ],
            depth_stencil_attachment={
                "view": self.depth_view,
                "depth_clear_value": 1.0,
                "depth_load_op": "clear",
                "depth_store_op": "store",
            },
        )
        main_rp.set_pipeline(self.pbr_pipeline)
        main_rp.set_bind_group(0, pbr_scene_bg)
        for m in meshes:
            main_rp.set_bind_group(1, m.bind_group)
            main_rp.set_vertex_buffer(0, m.vertex_buffer)
            main_rp.set_index_buffer(m.index_buffer, wgpu.IndexFormat.uint32)
            main_rp.draw_indexed(m.index_count, 1, 0, 0, 0)
        main_rp.end()

        # Pass 2b: Water Surface (Ocean Clipmap) + Cubic-Bezier GPU Grass into hdr_view + depth_view
        water_buf = bytearray(256)
        struct.pack_into("<16f", water_buf, 0, *view_proj.T.reshape(-1))
        struct.pack_into("<16f", water_buf, 64, *inv_view_proj.T.reshape(-1))
        struct.pack_into("<4f", water_buf, 128, float(eye[0]), float(eye[1]), float(eye[2]), float(time_sec))
        struct.pack_into("<4f", water_buf, 144, float(sun_dir[0]), float(sun_dir[1]), float(sun_dir[2]), float(sun_lux))
        struct.pack_into("<4f", water_buf, 160, float(prefs.wind_speed), float(prefs.cloud_coverage), float(prefs.water_clarity), float(prefs.swell_morph))
        struct.pack_into("<4f", water_buf, 176, float(origin_xz[0]), 0.0, float(origin_xz[1]), float(water_level))
        struct.pack_into("<4f", water_buf, 192, float(eye[0]), float(eye[2]), 160.0, 1.0 if prefs.gta6_pop_enabled else 0.0)
        struct.pack_into("<4f", water_buf, 208, 250.0, 65.0, 14.0, 1.8)
        self.queue.write_buffer(self.water_uniform_buf, 0, bytes(water_buf))

        water_entries = [
            {"binding": 0, "resource": {"buffer": self.water_uniform_buf, "offset": 0, "size": 224}},
            {"binding": 1, "resource": self.linear_repeat},
            {"binding": 2, "resource": self.linear_clamp},
            {"binding": 3, "resource": self.ocean_disp_texs[0].create_view()},
            {"binding": 4, "resource": self.ocean_disp_texs[1].create_view()},
            {"binding": 5, "resource": self.ocean_disp_texs[2].create_view()},
            {"binding": 6, "resource": self.ocean_disp_texs[3].create_view()},
            {"binding": 7, "resource": self.ocean_grad_texs[0].create_view()},
            {"binding": 8, "resource": self.ocean_grad_texs[1].create_view()},
            {"binding": 9, "resource": self.ocean_grad_texs[2].create_view()},
            {"binding": 10, "resource": self.ocean_grad_texs[3].create_view()},
            {"binding": 11, "resource": w_curr},
            {"binding": 12, "resource": self.white_view},
            {"binding": 13, "resource": self.env_sky_view},
            {"binding": 14, "resource": self.white_view},
        ]
        water_bg = self.device.create_bind_group(layout=self.water_bgl, entries=water_entries)
        water_rp = enc.begin_render_pass(
            color_attachments=[{"view": self.hdr_view, "load_op": "load", "store_op": "store"}],
            depth_stencil_attachment={"view": self.depth_view, "depth_load_op": "load", "depth_store_op": "store"},
        )
        water_rp.set_pipeline(self.water_pipeline)
        water_rp.set_bind_group(0, water_bg)
        water_rp.set_vertex_buffer(0, self.ocean_vbuf)
        water_rp.set_index_buffer(self.ocean_ibuf, wgpu.IndexFormat.uint32)
        water_rp.draw_indexed(self.ocean_index_count, 1, 0, 0, 0)

        if self.grass_count > 0:
            gr_bg = self.device.create_bind_group(
                layout=self.grass_render_bgl,
                entries=[
                    {"binding": 0, "resource": {"buffer": self.grass_scene_uniform_buf, "offset": 0, "size": 128}},
                    {"binding": 1, "resource": {"buffer": self.grass_visible_buf, "offset": 0, "size": self.grass_count * 32}},
                ],
            )
            water_rp.set_pipeline(self.grass_render_pipeline)
            water_rp.set_bind_group(0, gr_bg)
            water_rp.set_vertex_buffer(0, self.grass_vbuf)
            water_rp.set_index_buffer(self.grass_ibuf, wgpu.IndexFormat.uint32)
            water_rp.draw_indexed_indirect(self.grass_indirect_buf, 0)
        water_rp.end()

        # Pass 3: Radiance Cascades GI + Tight-Crevice GTAO
        gi_u = struct.pack("<16f8f", *np.linalg.inv(view_proj).T.reshape(-1), 1.0 / self.width, 1.0 / self.height, 1.2, 1.15, 1.0, float(sun_dir[1]), 0.0, 0.0)
        self.queue.write_buffer(self.gi_uniform_buf, 0, gi_u)
        gi_bg = self.device.create_bind_group(
            layout=self.gi_bgl,
            entries=[
                {"binding": 0, "resource": {"buffer": self.gi_uniform_buf, "offset": 0, "size": 96}},
                {"binding": 1, "resource": self.hdr_view},
                {"binding": 2, "resource": self.depth_view},
                {"binding": 3, "resource": self.linear_clamp},
            ],
        )
        gi_rp = enc.begin_render_pass(color_attachments=[{"view": self.gi_view, "load_op": "clear", "store_op": "store"}])
        gi_rp.set_pipeline(self.gi_pipeline)
        gi_rp.set_bind_group(0, gi_bg)
        gi_rp.draw(3, 1, 0, 0)
        gi_rp.end()

        # Pass 4: TAA (YCoCg Clamped)
        taa_curr_idx = self.frame_index % 2
        taa_prev_idx = 1 - taa_curr_idx
        self.queue.write_buffer(self.taa_uniform_buf, 0, struct.pack("<4f", 1.0 / self.width, 1.0 / self.height, 0.14 if self.frame_index > 0 else 1.0, 0.0))
        taa_bg = self.device.create_bind_group(
            layout=self.taa_bgl,
            entries=[
                {"binding": 0, "resource": {"buffer": self.taa_uniform_buf, "offset": 0, "size": 16}},
                {"binding": 1, "resource": self.gi_view},
                {"binding": 2, "resource": self.taa_views[taa_prev_idx]},
                {"binding": 3, "resource": self.vel_view},
                {"binding": 4, "resource": self.linear_clamp},
            ],
        )
        taa_rp = enc.begin_render_pass(color_attachments=[{"view": self.taa_views[taa_curr_idx], "load_op": "clear", "store_op": "store"}])
        taa_rp.set_pipeline(self.taa_pipeline)
        taa_rp.set_bind_group(0, taa_bg)
        taa_rp.draw(3, 1, 0, 0)
        taa_rp.end()

        # Pass 5: 256-Bin Compute Auto Exposure (EV 0.8 .. 1.8)
        self.queue.write_buffer(
            self.exposure_uniform_buf,
            0,
            struct.pack("<fffffIII", -5.0, 1.0 / 12.0, 1.0 / 60.0, 0.8, 1.8, self.width * self.height, 0, 0),
        )
        exp_bg = self.device.create_bind_group(
            layout=self.exp_bgl,
            entries=[
                {"binding": 0, "resource": {"buffer": self.exposure_uniform_buf, "offset": 0, "size": 32}},
                {"binding": 1, "resource": self.taa_views[taa_curr_idx]},
                {"binding": 2, "resource": {"buffer": self.histogram_buf, "offset": 0, "size": 1024}},
                {"binding": 3, "resource": {"buffer": self.exposure_out_buf, "offset": 0, "size": 16}},
            ],
        )
        exp_cp = enc.begin_compute_pass()
        exp_cp.set_pipeline(self.exp_hist_pipeline)
        exp_cp.set_bind_group(0, exp_bg)
        exp_cp.dispatch_workgroups(max(1, (self.width + 15) // 16), max(1, (self.height + 15) // 16), 1)
        exp_cp.set_pipeline(self.exp_avg_pipeline)
        exp_cp.dispatch_workgroups(1, 1, 1)
        exp_cp.end()

        # Pass 6: 6-Mip Dual-Filtering Bloom
        src_view = self.taa_views[taa_curr_idx]
        for mi, (_, mip_view, mw, mh) in enumerate(self.bloom_mips):
            self.queue.write_buffer(self.bloom_uniform_buf, 0, struct.pack("<4f", 1.0 / mw, 1.0 / mh, 1.35, 0.28))
            bbg = self.device.create_bind_group(
                layout=self.bloom_bgl,
                entries=[
                    {"binding": 0, "resource": {"buffer": self.bloom_uniform_buf, "offset": 0, "size": 16}},
                    {"binding": 1, "resource": src_view},
                    {"binding": 2, "resource": self.linear_clamp},
                ],
            )
            brp = enc.begin_render_pass(color_attachments=[{"view": mip_view, "load_op": "clear", "store_op": "store"}])
            brp.set_pipeline(self.bloom_prefilter_pipeline if mi == 0 else self.bloom_down_pipeline)
            brp.set_bind_group(0, bbg)
            brp.draw(3, 1, 0, 0)
            brp.end()
            src_view = mip_view

        # Pass 7: 0.25x Volumetric God Rays
        sun_clip = view_proj @ np.array([eye[0] + sun_dir[0] * 1000.0, eye[1] + sun_dir[1] * 1000.0, eye[2] + sun_dir[2] * 1000.0, 1.0], dtype=np.float32)
        sun_vis = 1.0 if sun_clip[3] > 0.1 and sun_dir[1] > -0.02 else 0.0
        sx_uv = float(sun_clip[0] / max(sun_clip[3], 1e-4) * 0.5 + 0.5)
        sy_uv = float(0.5 - sun_clip[1] / max(sun_clip[3], 1e-4) * 0.5)
        self.queue.write_buffer(self.god_rays_uniform_buf, 0, struct.pack("<8f", sx_uv, sy_uv, 0.85, 0.08, 0.94, 0.45, sun_vis, 0.0))
        rbg = self.device.create_bind_group(
            layout=self.ray_bgl,
            entries=[
                {"binding": 0, "resource": {"buffer": self.god_rays_uniform_buf, "offset": 0, "size": 32}},
                {"binding": 1, "resource": self.depth_view},
                {"binding": 2, "resource": self.linear_clamp},
            ],
        )
        rrp = enc.begin_render_pass(color_attachments=[{"view": self.god_rays_view, "load_op": "clear", "store_op": "store"}])
        rrp.set_pipeline(self.ray_pipeline)
        rrp.set_bind_group(0, rbg)
        rrp.draw(3, 1, 0, 0)
        rrp.end()

        # Pass 8: Final GTA 6 "200x Color Pop" Grade -> Swapchain (or Offscreen for smoke-test)
        if self.context is not None:
            out_tex = self.context.get_current_texture()
            out_view = out_tex.create_view()
        else:
            out_view = self.offscreen_out_view

        pop_flag = 1.0 if prefs.gta6_pop_enabled else 0.0
        self.queue.write_buffer(self.grade_uniform_buf, 0, struct.pack("<8f", 1.55, 1.35, 1.52, 1.30, pop_flag, 0.018, 0.16, 0.0))
        gbg = self.device.create_bind_group(
            layout=self.grade_bgl,
            entries=[
                {"binding": 0, "resource": {"buffer": self.grade_uniform_buf, "offset": 0, "size": 32}},
                {"binding": 1, "resource": self.taa_views[taa_curr_idx]},
                {"binding": 2, "resource": self.bloom_mips[0][1]},
                {"binding": 3, "resource": self.god_rays_view},
                {"binding": 4, "resource": self.linear_clamp},
                {"binding": 5, "resource": {"buffer": self.exposure_out_buf, "offset": 0, "size": 16}},
            ],
        )
        grp = enc.begin_render_pass(color_attachments=[{"view": out_view, "load_op": "clear", "store_op": "store"}])
        grp.set_pipeline(self.grade_pipeline)
        grp.set_bind_group(0, gbg)
        grp.draw(3, 1, 0, 0)
        grp.end()

        self.queue.submit([enc.finish()])
        if imgui_callback is not None:
            imgui_callback(self.device, out_view)
        self.prev_view_proj = view_proj.copy()
        self.frame_index += 1

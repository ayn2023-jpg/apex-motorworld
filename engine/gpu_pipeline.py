"""Native Vulkan/DX12/OpenGL swapchain, HDR + 3-CSM + Compute Ocean/Clouds/Grass/GI/TAA/Bloom/Grade pipeline."""

from dataclasses import dataclass
from io import BytesIO
import logging
import math

import numpy as np
from PIL import Image
import wgpu

from engine.math3d import csm_matrix, frustum_planes, look_at, perspective, sphere_visible
from engine.paths import ROOT

LOG = logging.getLogger(__name__)

SCENE_SIZE = 464        # 6 mat4 (384) + 5 vec4 (80)
MODEL_SIZE = 176        # 2 mat4 (128) + 3 vec4 (48)
SKY_SCENE_SIZE = 176    # 2 mat4 (128) + 3 vec4 (48)
WATER_SCENE_SIZE = 224  # 2 mat4 (128) + 6 vec4 (96)
GRASS_CULL_SIZE = 128   # 1 mat4 (64) + 4 vec4/uvec4 (64)
GRASS_SCENE_SIZE = 128  # 1 mat4 (64) + 4 vec4 (64)
DEPTH_FORMAT = "depth32float"
HDR_FORMAT = "rgba16float"
VEL_FORMAT = "rg16float"
CASCADE_SIZES = (250.0, 65.0, 14.0, 1.8)

VERTEX_LAYOUT = {
    "array_stride": 44,
    "step_mode": "vertex",
    "attributes": [
        {"shader_location": index, "offset": offset, "format": fmt}
        for index, (offset, fmt) in enumerate([
            (0, "float32x3"), (12, "float32x3"), (24, "float32x2"), (32, "float32x3"),
        ])
    ],
}


@dataclass
class Drawable:
    part: object
    vertices: object
    indices: object
    uniform: object
    bindings: object
    textures: tuple
    prev_transform: np.ndarray | None = None

    def close(self):
        self.vertices.destroy()
        self.indices.destroy()
        self.uniform.destroy()


@dataclass
class GrassChunk:
    origin: np.ndarray
    size: float
    count: int
    mask_tex: object
    cand_buf: object
    vis_buf: object
    ind_buf: object
    cull_buf: object

    def close(self):
        self.mask_tex.destroy()
        self.cand_buf.destroy()
        self.vis_buf.destroy()
        self.ind_buf.destroy()
        self.cull_buf.destroy()


def build_radial_water_grid(rings=72, sectors=96, max_radius=12000.0):
    """Concentric radial ocean clipmap mesh centered on the camera."""
    verts = [(0.0, 0.0)]
    for r_i in range(1, rings + 1):
        t = r_i / rings
        radius = (t ** 2.6) * max_radius
        for s_i in range(sectors):
            ang = (s_i / sectors) * math.tau
            verts.append((radius * math.cos(ang), radius * math.sin(ang)))
    indices = []
    for s_i in range(sectors):
        nxt = (s_i + 1) % sectors
        indices.extend((0, 1 + s_i, 1 + nxt))
    for r_i in range(1, rings):
        row0 = 1 + (r_i - 1) * sectors
        row1 = 1 + r_i * sectors
        for s_i in range(sectors):
            nxt = (s_i + 1) % sectors
            a, b = row0 + s_i, row0 + nxt
            c, d = row1 + s_i, row1 + nxt
            indices.extend((a, c, b, b, c, d))
    return np.asarray(verts, dtype=np.float32), np.asarray(indices, dtype=np.uint32)


def build_grass_blade_mesh(segments):
    """Generate Cubic-Bezier blade ribbon mesh (segments = 5 Balanced, 7 Ultra)."""
    verts = []
    for i in range(segments):
        t = i / segments
        verts.append((-1.0, t))
        verts.append((1.0, t))
    verts.append((0.0, 1.0))
    indices = []
    for i in range(segments - 1):
        b = i * 2
        indices.extend((b, b + 1, b + 2, b + 2, b + 1, b + 3))
    last = (segments - 1) * 2
    indices.extend((last, last + 1, segments * 2))
    return np.asarray(verts, dtype=np.float32), np.asarray(indices, dtype=np.uint32)


class Pipeline:
    def __init__(self, canvas):
        self.canvas = canvas
        self.adapter = wgpu.gpu.request_adapter_sync(power_preference="high-performance", canvas=canvas)
        self.device = self.adapter.request_device_sync(label="GT 1:1")
        self.queue = self.device.queue
        self.context = canvas.get_context("wgpu")
        self.target_format = self.context.get_preferred_format(self.adapter)
        self.present_mode = "fifo"
        self._configure_context("fifo")

        self.size = (0, 0)
        self.ultra_mode = False
        self.pop_enabled = True
        self.shadow_res = 2048
        self.ocean_res = 256
        self.frame_index = 0
        self.prev_view_proj = np.eye(4, dtype=np.float32)
        self.prev_wake_center = np.zeros(2, dtype=np.float32)
        self.ocean_initialized = False
        self.last_wind_key = None

        self.hdr = self.hdr_gi = self.hdr_taa = None
        self.taa_history = self.depth = self.velocity = None
        self.clouds_curr = self.clouds_prev = self.god_rays_tex = None
        self.bloom_mips = []
        self.textures = {}

        gpu = self.device
        self.scene_buf = self.buffer(SCENE_SIZE)
        self.sky_buf = self.buffer(SKY_SCENE_SIZE)
        self.env_sky_buf = self.buffer(SKY_SCENE_SIZE)
        self.water_buf = self.buffer(WATER_SCENE_SIZE)
        self.grade_buf = self.buffer(32)
        self.clouds_buf = self.buffer(112)
        self.rays_buf = self.buffer(32)
        self.gi_buf = self.buffer(96)
        self.taa_buf = self.buffer(16)
        self.exp_buf = self.buffer(32)
        self.bloom_prefilter_buf = self.buffer(16)
        self.bloom_down_bufs = [self.buffer(16) for _ in range(6)]
        self.bloom_up_bufs = [self.buffer(16) for _ in range(6)]
        self.grass_scene_buf = self.buffer(GRASS_SCENE_SIZE)

        # Dedicated immutable uniform buffers per FFT stage per cascade (max 9 log2 * 2 + 2 = 20 slots)
        self.fft_step_bufs = [[self.buffer(48) for _ in range(22)] for _ in range(4)]
        self.wake_param_buf = self.buffer(32)
        self.wake_emitters_buf = gpu.create_buffer(
            size=32 * 32, usage=wgpu.BufferUsage.STORAGE | wgpu.BufferUsage.COPY_DST
        )

        self.histogram_buf = gpu.create_buffer(
            size=256 * 4, usage=wgpu.BufferUsage.STORAGE | wgpu.BufferUsage.COPY_DST
        )
        self.exposure_buf = gpu.create_buffer(
            size=16, usage=wgpu.BufferUsage.STORAGE | wgpu.BufferUsage.COPY_DST
        )
        self.queue.write_buffer(self.exposure_buf, 0, np.array([1.25, 1.25, 1.25, 1.25], dtype=np.float32))

        self.linear_repeat = gpu.create_sampler(
            address_mode_u="repeat", address_mode_v="repeat",
            mag_filter="linear", min_filter="linear", mipmap_filter="linear",
        )
        self.linear_clamp = gpu.create_sampler(
            address_mode_u="clamp-to-edge", address_mode_v="clamp-to-edge",
            mag_filter="linear", min_filter="linear", mipmap_filter="linear",
        )
        self.shadow_sampler = gpu.create_sampler(
            address_mode_u="clamp-to-edge", address_mode_v="clamp-to-edge",
            mag_filter="linear", min_filter="linear", compare="less-equal",
        )
        self.white = self.image(None, True, (255, 255, 255, 255))
        self.flat_normal = self.image(None, False, (128, 128, 255, 255))

        self.env_sky = gpu.create_texture(
            size=(256, 128, 1), format=HDR_FORMAT,
            usage=wgpu.TextureUsage.RENDER_ATTACHMENT | wgpu.TextureUsage.TEXTURE_BINDING,
        )
        self.env_sky_view = self.env_sky.create_view()

        gv5, gi5 = build_grass_blade_mesh(5)
        self.grass_vb5 = gpu.create_buffer_with_data(data=gv5, usage=wgpu.BufferUsage.VERTEX)
        self.grass_ib5 = gpu.create_buffer_with_data(data=gi5, usage=wgpu.BufferUsage.INDEX)
        self.grass_ic5 = len(gi5)
        gv7, gi7 = build_grass_blade_mesh(7)
        self.grass_vb7 = gpu.create_buffer_with_data(data=gv7, usage=wgpu.BufferUsage.VERTEX)
        self.grass_ib7 = gpu.create_buffer_with_data(data=gi7, usage=wgpu.BufferUsage.INDEX)
        self.grass_ic7 = len(gi7)

        self._init_shadows(self.shadow_res)
        self._init_ocean(self.ocean_res)
        self._init_pipelines()

    def _configure_context(self, mode):
        try:
            self.context.configure(device=self.device, format=self.target_format, present_mode=mode)
            self.present_mode = mode
        except TypeError:
            self.context.configure(device=self.device, format=self.target_format)
            self.present_mode = "fifo"

    def set_ultra(self, enabled, high_fps=False):
        target_shadow = 4096 if enabled else 2048
        target_ocean = 512 if enabled else 256
        if enabled != self.ultra_mode:
            self.ultra_mode = enabled
            if target_shadow != self.shadow_res:
                self.shadow_res = target_shadow
                self._init_shadows(self.shadow_res)
                self._refresh_scene_bind()
            if target_ocean != self.ocean_res:
                self.ocean_res = target_ocean
                self._init_ocean(self.ocean_res)
                self.ocean_initialized = False
        desired_mode = "immediate" if high_fps else "fifo"
        if desired_mode != self.present_mode:
            self._configure_context(desired_mode)

    def shader(self, name):
        path = ROOT / "shaders" / name
        source = path.read_text(encoding="utf-8")
        try:
            return self.device.create_shader_module(label=name, code=source)
        except Exception as exc:
            LOG.error("Shader compile failed [%s]: %s", name, exc)
            for idx, line in enumerate(source.splitlines(), 1):
                if idx <= 200:
                    LOG.debug("%s:%d: %s", name, idx, line)
            return None

    def buffer(self, size):
        return self.device.create_buffer(size=size, usage=wgpu.BufferUsage.UNIFORM | wgpu.BufferUsage.COPY_DST)

    def _init_shadows(self, res):
        gpu = self.device
        self.shadow_maps = [
            gpu.create_texture(
                size=(res, res, 1), format=DEPTH_FORMAT,
                usage=wgpu.TextureUsage.RENDER_ATTACHMENT | wgpu.TextureUsage.TEXTURE_BINDING,
            )
            for _ in range(3)
        ]
        self.shadow_views = [t.create_view() for t in self.shadow_maps]

    def _init_ocean(self, res):
        gpu = self.device
        rw_usage = wgpu.TextureUsage.STORAGE_BINDING | wgpu.TextureUsage.TEXTURE_BINDING
        self.ocean_h0 = [gpu.create_texture(size=(res, res, 1), format="rgba32float", usage=rw_usage) for _ in range(4)]
        self.ocean_ping = [gpu.create_texture(size=(res, res, 1), format="rgba32float", usage=rw_usage) for _ in range(4)]
        self.ocean_pong = [gpu.create_texture(size=(res, res, 1), format="rgba32float", usage=rw_usage) for _ in range(4)]
        self.ocean_disp = [gpu.create_texture(size=(res, res, 1), format="rgba16float", usage=rw_usage) for _ in range(4)]
        self.ocean_grad = [gpu.create_texture(size=(res, res, 1), format="rgba16float", usage=rw_usage) for _ in range(4)]

        self.wake_textures = [
            gpu.create_texture(size=(512, 512, 1), format="rgba16float", usage=rw_usage)
            for _ in range(3)
        ]
        self.wake_idx = 0

        w_verts, w_idx = build_radial_water_grid()
        self.water_vbuf = gpu.create_buffer_with_data(data=w_verts, usage=wgpu.BufferUsage.VERTEX)
        self.water_ibuf = gpu.create_buffer_with_data(data=w_idx, usage=wgpu.BufferUsage.INDEX)
        self.water_icount = len(w_idx)

    def _init_pipelines(self):
        gpu = self.device
        V, F, C = wgpu.ShaderStage.VERTEX, wgpu.ShaderStage.FRAGMENT, wgpu.ShaderStage.COMPUTE
        VF = V | F

        surface_mod = self.shader("surface_pbr.wgsl")
        sky_mod = self.shader("sky_sol62.wgsl")
        grade_mod = self.shader("color_grade.wgsl")
        water_mod = self.shader("water_surface.wgsl")
        fft_mod = self.shader("fft_ocean.wgsl")
        wake_mod = self.shader("wake_sim.wgsl")
        clouds_mod = self.shader("clouds.wgsl")
        rays_mod = self.shader("god_rays.wgsl")
        gi_mod = self.shader("radiance_cascades.wgsl")
        taa_mod = self.shader("taa.wgsl")
        exp_mod = self.shader("auto_exposure.wgsl")
        bloom_mod = self.shader("bloom.wgsl")
        grass_cull_mod = self.shader("grass_cull.wgsl")
        grass_render_mod = self.shader("grass_render.wgsl")

        self.scene_layout = gpu.create_bind_group_layout(entries=[
            {"binding": 0, "visibility": VF, "buffer": {"type": "uniform"}},
            {"binding": 1, "visibility": F, "sampler": {"type": "comparison"}},
            {"binding": 2, "visibility": F, "texture": {"sample_type": "depth"}},
            {"binding": 3, "visibility": F, "texture": {"sample_type": "depth"}},
            {"binding": 4, "visibility": F, "texture": {"sample_type": "depth"}},
            {"binding": 5, "visibility": F, "sampler": {"type": "filtering"}},
            {"binding": 6, "visibility": F, "texture": {"sample_type": "float"}},
        ])
        self.model_layout = gpu.create_bind_group_layout(entries=[
            {"binding": 0, "visibility": VF, "buffer": {"type": "uniform"}},
            {"binding": 1, "visibility": F, "sampler": {"type": "filtering"}},
            *({"binding": i, "visibility": F, "texture": {"sample_type": "float"}} for i in range(2, 5)),
        ])
        self._refresh_scene_bind()

        pbr_layout = gpu.create_pipeline_layout(bind_group_layouts=[self.scene_layout, self.model_layout])
        pbr_targets = [{"format": HDR_FORMAT}, {"format": VEL_FORMAT}]

        self.surface_solid = gpu.create_render_pipeline(
            label="PBR Solid", layout=pbr_layout,
            vertex={"module": surface_mod, "entry_point": "vertex", "buffers": [VERTEX_LAYOUT]},
            primitive={"topology": "triangle-list", "cull_mode": "back", "front_face": "ccw"},
            depth_stencil={"format": DEPTH_FORMAT, "depth_write_enabled": True, "depth_compare": "less"},
            fragment={"module": surface_mod, "entry_point": "shade", "targets": pbr_targets},
        )
        self.surface_twosided = gpu.create_render_pipeline(
            label="PBR TwoSided", layout=pbr_layout,
            vertex={"module": surface_mod, "entry_point": "vertex", "buffers": [VERTEX_LAYOUT]},
            primitive={"topology": "triangle-list", "cull_mode": "none"},
            depth_stencil={"format": DEPTH_FORMAT, "depth_write_enabled": True, "depth_compare": "less"},
            fragment={"module": surface_mod, "entry_point": "shade", "targets": pbr_targets},
        )
        self.shadow_pipes = [
            gpu.create_render_pipeline(
                label=f"CSM Shadow {i}", layout=pbr_layout,
                vertex={"module": surface_mod, "entry_point": ep, "buffers": [VERTEX_LAYOUT]},
                primitive={"topology": "triangle-list", "cull_mode": "back", "front_face": "ccw"},
                depth_stencil={"format": DEPTH_FORMAT, "depth_write_enabled": True, "depth_compare": "less"},
            )
            for i, ep in enumerate(("shadow_vertex", "shadow_vertex_1", "shadow_vertex_2"))
        ]

        sky_layout = gpu.create_bind_group_layout(entries=[
            {"binding": 0, "visibility": VF, "buffer": {"type": "uniform"}},
        ])
        self.sky_bind = gpu.create_bind_group(layout=sky_layout, entries=[
            {"binding": 0, "resource": {"buffer": self.sky_buf}},
        ])
        self.env_sky_bind = gpu.create_bind_group(layout=sky_layout, entries=[
            {"binding": 0, "resource": {"buffer": self.env_sky_buf}},
        ])
        self.sky_pipe = gpu.create_render_pipeline(
            label="Sol 6.2 Sky", layout=gpu.create_pipeline_layout(bind_group_layouts=[sky_layout]),
            vertex={"module": sky_mod, "entry_point": "sky_vertex"},
            fragment={"module": sky_mod, "entry_point": "sky_shade", "targets": [{"format": HDR_FORMAT}]},
        )

        # Explicit BindGroupLayouts for every multi-entry & post pipeline
        self.fft_layout = gpu.create_bind_group_layout(entries=[
            {"binding": 0, "visibility": C, "buffer": {"type": "uniform"}},
            {"binding": 1, "visibility": C, "texture": {"sample_type": "unfilterable-float"}},
            {"binding": 2, "visibility": C, "texture": {"sample_type": "unfilterable-float"}},
            {"binding": 3, "visibility": C, "storage_texture": {"access": "write-only", "format": "rgba32float"}},
            {"binding": 4, "visibility": C, "storage_texture": {"access": "write-only", "format": "rgba16float"}},
            {"binding": 5, "visibility": C, "storage_texture": {"access": "write-only", "format": "rgba16float"}},
        ])
        fft_pl = gpu.create_pipeline_layout(bind_group_layouts=[self.fft_layout])
        self.fft_pipes = {}
        if fft_mod:
            for ep in ("init_spectrum", "time_evolve", "fft_butterfly", "assemble_ocean"):
                try:
                    self.fft_pipes[ep] = gpu.create_compute_pipeline(
                        label=f"FFT {ep}", layout=fft_pl, compute={"module": fft_mod, "entry_point": ep}
                    )
                except Exception as exc:
                    LOG.warning("FFT %s fallback: %s", ep, exc)

        self.wake_layout = gpu.create_bind_group_layout(entries=[
            {"binding": 0, "visibility": C, "buffer": {"type": "uniform"}},
            {"binding": 1, "visibility": C, "buffer": {"type": "read-only-storage"}},
            {"binding": 2, "visibility": C, "texture": {"sample_type": "float"}},
            {"binding": 3, "visibility": C, "texture": {"sample_type": "float"}},
            {"binding": 4, "visibility": C, "storage_texture": {"access": "write-only", "format": "rgba16float"}},
        ])
        self.wake_pipe = None
        if wake_mod:
            try:
                self.wake_pipe = gpu.create_compute_pipeline(
                    label="Wake Sim", layout=gpu.create_pipeline_layout(bind_group_layouts=[self.wake_layout]),
                    compute={"module": wake_mod, "entry_point": "simulate_wake"},
                )
            except Exception as exc:
                LOG.warning("Wake pipeline fallback: %s", exc)

        self.water_layout = gpu.create_bind_group_layout(entries=[
            {"binding": 0, "visibility": VF, "buffer": {"type": "uniform"}},
            {"binding": 1, "visibility": VF, "sampler": {"type": "filtering"}},
            {"binding": 2, "visibility": VF, "sampler": {"type": "filtering"}},
            *({"binding": i, "visibility": VF, "texture": {"sample_type": "float"}} for i in range(3, 15)),
        ])
        self.water_pipe = None
        if water_mod:
            try:
                self.water_pipe = gpu.create_render_pipeline(
                    label="Water Clipmap", layout=gpu.create_pipeline_layout(bind_group_layouts=[self.water_layout]),
                    vertex={"module": water_mod, "entry_point": "vertex", "buffers": [
                        {"array_stride": 8, "step_mode": "vertex", "attributes": [{"shader_location": 0, "offset": 0, "format": "float32x2"}]}
                    ]},
                    primitive={"topology": "triangle-list", "cull_mode": "none"},
                    depth_stencil={"format": DEPTH_FORMAT, "depth_write_enabled": True, "depth_compare": "less"},
                    fragment={"module": water_mod, "entry_point": "shade", "targets": [{"format": HDR_FORMAT}]},
                )
            except Exception as exc:
                LOG.warning("Water render pipeline fallback: %s", exc)

        self.clouds_layout = gpu.create_bind_group_layout(entries=[
            {"binding": 0, "visibility": F, "buffer": {"type": "uniform"}},
            {"binding": 1, "visibility": F, "texture": {"sample_type": "float"}},
            {"binding": 2, "visibility": F, "sampler": {"type": "filtering"}},
        ])
        clouds_pl = gpu.create_pipeline_layout(bind_group_layouts=[self.clouds_layout])
        self.clouds_pipe = self._build_quad(clouds_mod, "Clouds", clouds_pl)
        self.clouds_comp_pipe = None
        if clouds_mod:
            try:
                self.clouds_comp_pipe = gpu.create_render_pipeline(
                    label="Composite Clouds", layout=clouds_pl,
                    vertex={"module": clouds_mod, "entry_point": "vertex"},
                    fragment={"module": clouds_mod, "entry_point": "composite_clouds", "targets": [{
                        "format": HDR_FORMAT,
                        "blend": {
                            "color": {"operation": "add", "src_factor": "one", "dst_factor": "src-alpha"},
                            "alpha": {"operation": "add", "src_factor": "zero", "dst_factor": "one"},
                        },
                    }]},
                )
            except Exception as exc:
                LOG.warning("Cloud composite fallback: %s", exc)

        self.grass_cull_layout = gpu.create_bind_group_layout(entries=[
            {"binding": 0, "visibility": C, "buffer": {"type": "uniform"}},
            {"binding": 1, "visibility": C, "texture": {"sample_type": "float"}},
            {"binding": 2, "visibility": C, "sampler": {"type": "filtering"}},
            {"binding": 3, "visibility": C, "buffer": {"type": "read-only-storage"}},
            {"binding": 4, "visibility": C, "buffer": {"type": "storage"}},
            {"binding": 5, "visibility": C, "buffer": {"type": "storage"}},
        ])
        self.grass_render_layout = gpu.create_bind_group_layout(entries=[
            {"binding": 0, "visibility": VF, "buffer": {"type": "uniform"}},
            {"binding": 1, "visibility": V, "buffer": {"type": "read-only-storage"}},
        ])
        self.grass_cull_pipe = self.grass_render_pipe = None
        if grass_cull_mod and grass_render_mod:
            try:
                self.grass_cull_pipe = gpu.create_compute_pipeline(
                    label="Grass Cull", layout=gpu.create_pipeline_layout(bind_group_layouts=[self.grass_cull_layout]),
                    compute={"module": grass_cull_mod, "entry_point": "cull_grass"},
                )
                self.grass_render_pipe = gpu.create_render_pipeline(
                    label="Grass Render", layout=gpu.create_pipeline_layout(bind_group_layouts=[self.grass_render_layout]),
                    vertex={"module": grass_render_mod, "entry_point": "vertex", "buffers": [
                        {"array_stride": 8, "step_mode": "vertex", "attributes": [{"shader_location": 0, "offset": 0, "format": "float32x2"}]}
                    ]},
                    primitive={"topology": "triangle-list", "cull_mode": "none"},
                    depth_stencil={"format": DEPTH_FORMAT, "depth_write_enabled": True, "depth_compare": "less"},
                    fragment={"module": grass_render_mod, "entry_point": "shade", "targets": [{"format": HDR_FORMAT}]},
                )
            except Exception as exc:
                LOG.warning("Grass pipeline fallback: %s", exc)

        self.rays_layout = gpu.create_bind_group_layout(entries=[
            {"binding": 0, "visibility": F, "buffer": {"type": "uniform"}},
            {"binding": 1, "visibility": F, "texture": {"sample_type": "depth"}},
            {"binding": 2, "visibility": F, "sampler": {"type": "filtering"}},
        ])
        self.rays_pipe = self._build_quad(rays_mod, "God Rays", gpu.create_pipeline_layout(bind_group_layouts=[self.rays_layout]))

        self.gi_layout = gpu.create_bind_group_layout(entries=[
            {"binding": 0, "visibility": F, "buffer": {"type": "uniform"}},
            {"binding": 1, "visibility": F, "texture": {"sample_type": "float"}},
            {"binding": 2, "visibility": F, "texture": {"sample_type": "depth"}},
            {"binding": 3, "visibility": F, "sampler": {"type": "filtering"}},
        ])
        self.gi_pipe = self._build_quad(gi_mod, "Radiance Cascades", gpu.create_pipeline_layout(bind_group_layouts=[self.gi_layout]))

        self.taa_layout = gpu.create_bind_group_layout(entries=[
            {"binding": 0, "visibility": F, "buffer": {"type": "uniform"}},
            {"binding": 1, "visibility": F, "texture": {"sample_type": "float"}},
            {"binding": 2, "visibility": F, "texture": {"sample_type": "float"}},
            {"binding": 3, "visibility": F, "texture": {"sample_type": "float"}},
            {"binding": 4, "visibility": F, "sampler": {"type": "filtering"}},
        ])
        self.taa_pipe = self._build_quad(taa_mod, "TAA", gpu.create_pipeline_layout(bind_group_layouts=[self.taa_layout]))

        self.bloom_layout = gpu.create_bind_group_layout(entries=[
            {"binding": 0, "visibility": F, "buffer": {"type": "uniform"}},
            {"binding": 1, "visibility": F, "texture": {"sample_type": "float"}},
            {"binding": 2, "visibility": F, "sampler": {"type": "filtering"}},
        ])
        bloom_pl = gpu.create_pipeline_layout(bind_group_layouts=[self.bloom_layout])
        self.bloom_prefilter = self._build_quad(bloom_mod, "Bloom Prefilter", bloom_pl, frag="downsample_prefilter")
        self.bloom_down = self._build_quad(bloom_mod, "Bloom Down", bloom_pl, frag="downsample")
        self.bloom_up = self._build_quad(bloom_mod, "Bloom Up", bloom_pl, frag="upsample")

        self.exp_layout = gpu.create_bind_group_layout(entries=[
            {"binding": 0, "visibility": C, "buffer": {"type": "uniform"}},
            {"binding": 1, "visibility": C, "texture": {"sample_type": "float"}},
            {"binding": 2, "visibility": C, "buffer": {"type": "storage"}},
            {"binding": 3, "visibility": C, "buffer": {"type": "storage"}},
        ])
        exp_pl = gpu.create_pipeline_layout(bind_group_layouts=[self.exp_layout])
        self.exp_hist_pipe = self.exp_avg_pipe = None
        if exp_mod:
            try:
                self.exp_hist_pipe = gpu.create_compute_pipeline(
                    label="AutoExp Hist", layout=exp_pl, compute={"module": exp_mod, "entry_point": "build_histogram"}
                )
                self.exp_avg_pipe = gpu.create_compute_pipeline(
                    label="AutoExp Avg", layout=exp_pl, compute={"module": exp_mod, "entry_point": "average_exposure"}
                )
            except Exception as exc:
                LOG.warning("Auto-exposure fallback: %s", exc)

        self.grade_layout = gpu.create_bind_group_layout(entries=[
            {"binding": 0, "visibility": F, "buffer": {"type": "uniform"}},
            {"binding": 1, "visibility": F, "texture": {"sample_type": "float"}},
            {"binding": 2, "visibility": F, "texture": {"sample_type": "float"}},
            {"binding": 3, "visibility": F, "texture": {"sample_type": "float"}},
            {"binding": 4, "visibility": F, "buffer": {"type": "read-only-storage"}},
            {"binding": 5, "visibility": F, "sampler": {"type": "filtering"}},
        ])
        self.grade_pipe = gpu.create_render_pipeline(
            label="GTA6 Color Grade", layout=gpu.create_pipeline_layout(bind_group_layouts=[self.grade_layout]),
            vertex={"module": grade_mod, "entry_point": "vertex"},
            fragment={
                "module": grade_mod, "entry_point": "fragment",
                "constants": {"gamma_encode": not self.target_format.endswith("-srgb")},
                "targets": [{"format": self.target_format}],
            },
        )

    def _build_quad(self, module, label, layout, frag="shade"):
        if not module:
            return None
        try:
            return self.device.create_render_pipeline(
                label=label, layout=layout,
                vertex={"module": module, "entry_point": "vertex"},
                fragment={"module": module, "entry_point": frag, "targets": [{"format": HDR_FORMAT}]},
            )
        except Exception as exc:
            LOG.warning("%s pipeline fallback: %s", label, exc)
            return None

    def _refresh_scene_bind(self):
        self.scene_bind = self.device.create_bind_group(layout=self.scene_layout, entries=[
            {"binding": 0, "resource": {"buffer": self.scene_buf}},
            {"binding": 1, "resource": self.shadow_sampler},
            {"binding": 2, "resource": self.shadow_views[0]},
            {"binding": 3, "resource": self.shadow_views[1]},
            {"binding": 4, "resource": self.shadow_views[2]},
            {"binding": 5, "resource": self.linear_clamp},
            {"binding": 6, "resource": self.env_sky_view},
        ])

    def upload_grass(self, origin, size, grass_blades, exclusion_mask):
        if grass_blades is None or len(grass_blades) == 0 or exclusion_mask is None:
            return None
        gpu = self.device
        res = exclusion_mask.shape[0]
        rgba = np.zeros((res, res, 4), dtype=np.uint8)
        rgba[:, :, 0] = np.clip(exclusion_mask * 255.0, 0, 255).astype(np.uint8)
        rgba[:, :, 3] = 255
        mask_tex = gpu.create_texture(
            size=(res, res, 1), format="rgba8unorm",
            usage=wgpu.TextureUsage.TEXTURE_BINDING | wgpu.TextureUsage.COPY_DST,
        )
        self.queue.write_texture(
            {"texture": mask_tex}, rgba.tobytes(),
            {"bytes_per_row": res * 4, "rows_per_image": res}, (res, res, 1),
        )
        cand_buf = gpu.create_buffer_with_data(
            data=np.ascontiguousarray(grass_blades, dtype=np.float32),
            usage=wgpu.BufferUsage.STORAGE,
        )
        vis_buf = gpu.create_buffer(
            size=len(grass_blades) * 32, usage=wgpu.BufferUsage.STORAGE,
        )
        ind_buf = gpu.create_buffer(
            size=20, usage=wgpu.BufferUsage.INDIRECT | wgpu.BufferUsage.STORAGE | wgpu.BufferUsage.COPY_DST,
        )
        cull_buf = self.buffer(GRASS_CULL_SIZE)
        return GrassChunk(np.asarray(origin, dtype=np.float64), float(size), len(grass_blades),
                          mask_tex, cand_buf, vis_buf, ind_buf, cull_buf)

    def image(self, source, srgb, default=(255, 255, 255, 255)):
        if source is None:
            image = Image.new("RGBA", (1, 1), default)
        else:
            with Image.open(BytesIO(source)) as data:
                image = data.convert("RGBA")
        width, height = image.size
        format_ = "rgba8unorm-srgb" if srgb else "rgba8unorm"
        levels = 1 + max(width, height).bit_length() - 1
        texture = self.device.create_texture(
            size=(width, height, 1), format=format_, mip_level_count=levels,
            usage=wgpu.TextureUsage.TEXTURE_BINDING | wgpu.TextureUsage.COPY_DST,
        )
        for level in range(levels):
            if level:
                width, height = max(1, width // 2), max(1, height // 2)
                image = image.resize((width, height), Image.Resampling.BOX)
            self.queue.write_texture(
                {"texture": texture, "mip_level": level}, image.tobytes(),
                {"bytes_per_row": width * 4, "rows_per_image": height}, (width, height, 1),
            )
        return texture

    def acquire_image(self, data, srgb, default):
        if data is None:
            return default, None
        key = (data, srgb)
        cached = self.textures.get(key)
        if cached is None:
            cached = [self.image(data, srgb), 0]
            self.textures[key] = cached
        cached[1] += 1
        return cached[0], key

    def upload(self, part):
        gpu = self.device
        material = part.material
        verts = gpu.create_buffer_with_data(data=np.ascontiguousarray(part.vertices), usage=wgpu.BufferUsage.VERTEX)
        indices = gpu.create_buffer_with_data(data=np.ascontiguousarray(part.indexes), usage=wgpu.BufferUsage.INDEX)
        uniform = self.buffer(MODEL_SIZE)
        entries = [{"binding": 0, "resource": {"buffer": uniform}}, {"binding": 1, "resource": self.linear_repeat}]
        image_keys = []
        for slot, (data, srgb, fallback) in enumerate([
            (material.albedo, True, self.white),
            (material.normal, False, self.flat_normal),
            (material.orm, False, self.white),
        ], 2):
            texture, key = self.acquire_image(data, srgb, fallback)
            entries.append({"binding": slot, "resource": texture.create_view()})
            if key is not None:
                image_keys.append(key)
        bind = gpu.create_bind_group(layout=self.model_layout, entries=entries)
        return Drawable(part, verts, indices, uniform, bind, tuple(image_keys))

    def release(self, drawable):
        drawable.close()
        for key in drawable.textures:
            cached = self.textures[key]
            cached[1] -= 1
            if cached[1] == 0:
                cached[0].destroy()
                del self.textures[key]

    def resize(self, size):
        if self.size == size:
            return
        for tex in (self.hdr, self.hdr_gi, self.hdr_taa, self.taa_history, self.depth,
                    self.velocity, self.clouds_curr, self.clouds_prev, self.god_rays_tex):
            if tex is not None:
                tex.destroy()
        for m in self.bloom_mips:
            m.destroy()
        self.bloom_mips = []

        self.size = size
        w, h = size
        gpu = self.device
        rs = wgpu.TextureUsage.RENDER_ATTACHMENT | wgpu.TextureUsage.TEXTURE_BINDING
        rsc = rs | wgpu.TextureUsage.COPY_SRC | wgpu.TextureUsage.COPY_DST
        self.hdr = gpu.create_texture(size=(w, h, 1), format=HDR_FORMAT, usage=rs)
        self.hdr_gi = gpu.create_texture(size=(w, h, 1), format=HDR_FORMAT, usage=rs)
        self.hdr_taa = gpu.create_texture(size=(w, h, 1), format=HDR_FORMAT, usage=rsc)
        self.taa_history = gpu.create_texture(size=(w, h, 1), format=HDR_FORMAT, usage=rsc)
        self.depth = gpu.create_texture(size=(w, h, 1), format=DEPTH_FORMAT, usage=rs)
        self.velocity = gpu.create_texture(size=(w, h, 1), format=VEL_FORMAT, usage=rs)

        cw, ch = max(1, w // 2), max(1, h // 2)
        self.clouds_curr = gpu.create_texture(size=(cw, ch, 1), format=HDR_FORMAT, usage=rsc)
        self.clouds_prev = gpu.create_texture(size=(cw, ch, 1), format=HDR_FORMAT, usage=rsc)
        rw, rh = max(1, w // 4), max(1, h // 4)
        self.god_rays_tex = gpu.create_texture(size=(rw, rh, 1), format=HDR_FORMAT, usage=rs)

        bw, bh = max(1, w // 2), max(1, h // 2)
        for _ in range(6):
            self.bloom_mips.append(gpu.create_texture(size=(bw, bh, 1), format=HDR_FORMAT, usage=rs))
            bw, bh = max(1, bw // 2), max(1, bh // 2)

    def _fft_params(self, cascade_size, res, wind_speed, time_s, swell_morph, c_idx, step_idx=0, horiz=1):
        arr = np.zeros(12, dtype=np.float32)
        arr[0] = cascade_size
        arr.view(np.uint32)[1] = res
        arr[2] = max(0.5, wind_speed)
        arr[3] = 0.82
        arr[4] = 0.57
        arr[5] = 0.85 + swell_morph * 0.75
        arr[6] = time_s
        arr[7] = swell_morph
        arr.view(np.uint32)[8] = c_idx
        arr.view(np.uint32)[9] = step_idx
        arr.view(np.uint32)[10] = horiz
        return arr.tobytes()

    def _run_ocean_and_wake(self, encoder, time_s, dt, wind_speed, swell_morph, wake_center_xz, emitters):
        res = self.ocean_res
        wg = max(1, res // 16)
        log2_n = int(math.log2(res))
        wind_key = (round(wind_speed, 1), round(swell_morph, 2), res)
        need_init = not self.ocean_initialized or wind_key != self.last_wind_key

        if len(self.fft_pipes) == 4:
            for c_idx, c_size in enumerate(CASCADE_SIZES):
                step_bufs = self.fft_step_bufs[c_idx]
                h0_v = self.ocean_h0[c_idx].create_view()
                ping_v = self.ocean_ping[c_idx].create_view()
                pong_v = self.ocean_pong[c_idx].create_view()
                disp_v = self.ocean_disp[c_idx].create_view()
                grad_v = self.ocean_grad[c_idx].create_view()

                if need_init:
                    pbuf = step_bufs[0]
                    self.queue.write_buffer(pbuf, 0, self._fft_params(c_size, res, wind_speed, time_s, swell_morph, c_idx))
                    pass_init = encoder.begin_compute_pass()
                    pass_init.set_pipeline(self.fft_pipes["init_spectrum"])
                    pass_init.set_bind_group(0, self.device.create_bind_group(
                        layout=self.fft_layout, entries=[
                            {"binding": 0, "resource": {"buffer": pbuf}},
                            {"binding": 1, "resource": ping_v},
                            {"binding": 2, "resource": ping_v},
                            {"binding": 3, "resource": h0_v},
                            {"binding": 4, "resource": disp_v},
                            {"binding": 5, "resource": grad_v},
                        ],
                    ))
                    pass_init.dispatch_workgroups(wg, wg, 1)
                    pass_init.end()

                # Time evolution: h0 -> ping
                pbuf = step_bufs[1]
                self.queue.write_buffer(pbuf, 0, self._fft_params(c_size, res, wind_speed, time_s, swell_morph, c_idx))
                pass_evo = encoder.begin_compute_pass()
                pass_evo.set_pipeline(self.fft_pipes["time_evolve"])
                pass_evo.set_bind_group(0, self.device.create_bind_group(
                    layout=self.fft_layout, entries=[
                        {"binding": 0, "resource": {"buffer": pbuf}},
                        {"binding": 1, "resource": h0_v},
                        {"binding": 2, "resource": h0_v},
                        {"binding": 3, "resource": ping_v},
                        {"binding": 4, "resource": disp_v},
                        {"binding": 5, "resource": grad_v},
                    ],
                ))
                pass_evo.dispatch_workgroups(wg, wg, 1)
                pass_evo.end()

                # Stockham 2D IFFT butterfly ping-pong (horizontal then vertical -> 2*log2_n passes ends in ping)
                src_is_ping = True
                slot = 2
                for horiz in (1, 0):
                    for s_i in range(log2_n):
                        pbuf = step_bufs[slot]
                        slot += 1
                        self.queue.write_buffer(pbuf, 0, self._fft_params(
                            c_size, res, wind_speed, time_s, swell_morph, c_idx, s_i, horiz
                        ))
                        in_v = ping_v if src_is_ping else pong_v
                        out_v = pong_v if src_is_ping else ping_v
                        pass_fft = encoder.begin_compute_pass()
                        pass_fft.set_pipeline(self.fft_pipes["fft_butterfly"])
                        pass_fft.set_bind_group(0, self.device.create_bind_group(
                            layout=self.fft_layout, entries=[
                                {"binding": 0, "resource": {"buffer": pbuf}},
                                {"binding": 1, "resource": h0_v},
                                {"binding": 2, "resource": in_v},
                                {"binding": 3, "resource": out_v},
                                {"binding": 4, "resource": disp_v},
                                {"binding": 5, "resource": grad_v},
                            ],
                        ))
                        pass_fft.dispatch_workgroups(wg, wg, 1)
                        pass_fft.end()
                        src_is_ping = not src_is_ping

                # Assemble displacement & slope/Jacobian textures from final ping
                pbuf = step_bufs[21]
                self.queue.write_buffer(pbuf, 0, self._fft_params(c_size, res, wind_speed, time_s, swell_morph, c_idx))
                pass_asm = encoder.begin_compute_pass()
                pass_asm.set_pipeline(self.fft_pipes["assemble_ocean"])
                pass_asm.set_bind_group(0, self.device.create_bind_group(
                    layout=self.fft_layout, entries=[
                        {"binding": 0, "resource": {"buffer": pbuf}},
                        {"binding": 1, "resource": h0_v},
                        {"binding": 2, "resource": ping_v},
                        {"binding": 3, "resource": pong_v},
                        {"binding": 4, "resource": disp_v},
                        {"binding": 5, "resource": grad_v},
                    ],
                ))
                pass_asm.dispatch_workgroups(wg, wg, 1)
                pass_asm.end()

            self.ocean_initialized = True
            self.last_wind_key = wind_key

        if self.wake_pipe:
            w_arr = np.zeros(8, dtype=np.float32)
            w_arr[0:2] = wake_center_xz
            w_arr[2:4] = self.prev_wake_center
            w_arr[4] = 160.0
            w_arr[5] = min(0.033, max(0.004, dt))
            w_arr[6] = 0.992
            w_arr.view(np.uint32)[7] = min(32, len(emitters))
            self.queue.write_buffer(self.wake_param_buf, 0, w_arr.tobytes())
            if emitters:
                e_data = np.zeros((32, 8), dtype=np.float32)
                for idx, e in enumerate(emitters[:32]):
                    e_data[idx, :7] = e
                self.queue.write_buffer(self.wake_emitters_buf, 0, e_data.tobytes())

            t_prev = self.wake_textures[self.wake_idx]
            t_curr = self.wake_textures[(self.wake_idx + 1) % 3]
            t_next = self.wake_textures[(self.wake_idx + 2) % 3]
            pass_wake = encoder.begin_compute_pass()
            pass_wake.set_pipeline(self.wake_pipe)
            pass_wake.set_bind_group(0, self.device.create_bind_group(
                layout=self.wake_layout, entries=[
                    {"binding": 0, "resource": {"buffer": self.wake_param_buf}},
                    {"binding": 1, "resource": {"buffer": self.wake_emitters_buf}},
                    {"binding": 2, "resource": t_prev.create_view()},
                    {"binding": 3, "resource": t_curr.create_view()},
                    {"binding": 4, "resource": t_next.create_view()},
                ],
            ))
            pass_wake.dispatch_workgroups(512 // 16, 512 // 16, 1)
            pass_wake.end()
            self.wake_idx = (self.wake_idx + 1) % 3
            self.prev_wake_center = np.asarray(wake_center_xz, dtype=np.float32).copy()

    def draw(self, view_projection, eye, sun, weather, objects, *,
             player_pos=(0.0, 0.0, 0.0), water_level=0.2, water_clarity=0.85,
             swell_morph=0.35, wind_speed=7.5, wake_emitters=(), grass_chunks=(), dt=0.016):
        width, height = self.canvas.get_physical_size()
        if min(width, height) <= 0:
            return
        self.resize((width, height))
        self.frame_index += 1

        vp = np.asarray(view_projection, dtype=np.float32)
        inverse = np.linalg.inv(vp).astype(np.float32)
        csm0 = csm_matrix(player_pos, sun[:3], 28.0)
        csm1 = csm_matrix(player_pos, sun[:3], 140.0)
        csm2 = csm_matrix(player_pos, sun[:3], 520.0)

        scene_data = np.concatenate((
            vp.T.ravel(), inverse.T.ravel(), self.prev_view_proj.T.ravel(),
            csm0.T.ravel(), csm1.T.ravel(), csm2.T.ravel(),
            np.array((28.0, 140.0, 620.0, 30000.0), dtype=np.float32),
            np.array((*eye, weather[0]), dtype=np.float32),
            np.array(sun, dtype=np.float32),
            np.array(weather, dtype=np.float32),
            np.array((0.23, 0.66, 1.0, 2.1), dtype=np.float32),
        ))
        self.queue.write_buffer(self.scene_buf, 0, scene_data.astype(np.float32))

        sky_data = np.concatenate((
            vp.T.ravel(), inverse.T.ravel(),
            np.array((*eye, weather[0]), dtype=np.float32),
            np.array(sun, dtype=np.float32),
            np.array((wind_speed, weather[1], water_clarity, swell_morph), dtype=np.float32),
        ))
        self.queue.write_buffer(self.sky_buf, 0, sky_data.astype(np.float32))

        # Fixed wide horizon camera for PMREM sky environment texture (for metallic clearcoat + ocean)
        env_eye = np.array((0.0, 12.0, 0.0), dtype=np.float32)
        env_vp = perspective(105.0, 2.0) @ look_at(env_eye, np.array((0.0, 26.0, 120.0), dtype=np.float32))
        env_inv = np.linalg.inv(env_vp).astype(np.float32)
        env_sky_data = np.concatenate((
            env_vp.T.ravel(), env_inv.T.ravel(),
            np.array((*env_eye, weather[0]), dtype=np.float32),
            np.array(sun, dtype=np.float32),
            np.array((wind_speed, weather[1], water_clarity, swell_morph), dtype=np.float32),
        ))
        self.queue.write_buffer(self.env_sky_buf, 0, env_sky_data.astype(np.float32))

        # Frustum culling & uniform upload
        planes = frustum_planes(vp)
        visible_objects = []
        p_pos = np.asarray(player_pos, dtype=np.float32)
        for drawable, transform, paint in objects:
            p = drawable.part
            center = transform[:3, :3] @ p.bounds_center + transform[:3, 3]
            scale_max = max(float(np.linalg.norm(transform[:3, i])) for i in range(3))
            radius = p.bounds_radius * scale_max
            if not sphere_visible(planes, center, radius):
                continue
            mat = p.material
            prev_t = drawable.prev_transform if drawable.prev_transform is not None else transform
            data = np.concatenate((
                transform.T.ravel(),
                prev_t.T.ravel(),
                np.asarray(paint if paint is not None and mat.paint else mat.color, dtype=np.float32),
                np.array((mat.roughness, mat.metalness, mat.clearcoat, mat.alpha_cutoff), dtype=np.float32),
                np.array((float(mat.normal is not None), float(mat.orm is not None), float(mat.water), mat.emissive), dtype=np.float32),
            ))
            self.queue.write_buffer(drawable.uniform, 0, data.astype(np.float32))
            drawable.prev_transform = transform.copy()
            dist_p = float(np.linalg.norm(center - p_pos)) - radius
            visible_objects.append((drawable, mat.double_sided, dist_p))

        # GPU Grass Culling Setup
        max_grass_dist = 200.0 if self.ultra_mode else 85.0
        grass_seg = 7 if self.ultra_mode else 5
        grass_ic = self.grass_ic7 if self.ultra_mode else self.grass_ic5
        grass_vb = self.grass_vb7 if self.ultra_mode else self.grass_vb5
        grass_ib = self.grass_ib7 if self.ultra_mode else self.grass_ib5
        active_grass = []
        origin_xz = np.array((weather[2], weather[3]), dtype=np.float64)
        if self.grass_cull_pipe and self.grass_render_pipe and grass_chunks:
            for gc in grass_chunks:
                rel_xz = gc.origin[::2] - origin_xz
                center_xz = rel_xz + gc.size * 0.5
                if math.hypot(center_xz[0] - eye[0], center_xz[1] - eye[2]) > gc.size * 0.8 + max_grass_dist:
                    continue
                self.queue.write_buffer(gc.ind_buf, 0, np.array((grass_ic, 0, 0, 0, 0), dtype=np.uint32).tobytes())
                cull_params = np.zeros(32, dtype=np.float32)
                cull_params[:16] = vp.T.ravel()
                cull_params[16:20] = (*eye, max_grass_dist)
                cull_params[20:24] = (0.0, 0.0, 1.0 / gc.size, 1.0 / gc.size)
                cull_params[24:28] = (float(rel_xz[0]), float(rel_xz[1]), 0.0, 0.0)
                cull_params.view(np.uint32)[28:32] = (int(math.sqrt(gc.count)), grass_ic, gc.count, int(self.ultra_mode))
                self.queue.write_buffer(gc.cull_buf, 0, cull_params.tobytes())
                active_grass.append(gc)

        encoder = self.device.create_command_encoder()
        self._run_ocean_and_wake(
            encoder, weather[0], dt, wind_speed, swell_morph, (player_pos[0], player_pos[2]), wake_emitters
        )

        # Dispatch GPU Grass Frustum + Exclusion Mask Cullers
        if active_grass:
            g_cull = encoder.begin_compute_pass()
            g_cull.set_pipeline(self.grass_cull_pipe)
            for gc in active_grass:
                g_cull.set_bind_group(0, self.device.create_bind_group(
                    layout=self.grass_cull_layout, entries=[
                        {"binding": 0, "resource": {"buffer": gc.cull_buf}},
                        {"binding": 1, "resource": gc.mask_tex.create_view()},
                        {"binding": 2, "resource": self.linear_clamp},
                        {"binding": 3, "resource": {"buffer": gc.cand_buf}},
                        {"binding": 4, "resource": {"buffer": gc.vis_buf}},
                        {"binding": 5, "resource": {"buffer": gc.ind_buf}},
                    ],
                ))
                g_cull.dispatch_workgroups(max(1, (gc.count + 63) // 64), 1, 1)
            g_cull.end()

        # Render Horizon Environment Sky Texture for Clearcoat/Ocean Reflections
        env_pass = encoder.begin_render_pass(color_attachments=[{
            "view": self.env_sky_view, "load_op": "clear", "store_op": "store", "clear_value": (0.1, 0.3, 0.6, 1.0),
        }])
        env_pass.set_pipeline(self.sky_pipe)
        env_pass.set_bind_group(0, self.env_sky_bind)
        env_pass.draw(3)
        env_pass.end()

        # 3-Cascade CSM Shadow Passes
        cascade_dists = (45.0, 175.0, 620.0)
        for c_i in range(3):
            s_pass = encoder.begin_render_pass(
                color_attachments=[],
                depth_stencil_attachment={
                    "view": self.shadow_views[c_i], "depth_clear_value": 1.0,
                    "depth_load_op": "clear", "depth_store_op": "store",
                },
            )
            s_pass.set_pipeline(self.shadow_pipes[c_i])
            s_pass.set_bind_group(0, self.scene_bind)
            max_d = cascade_dists[c_i]
            for drawable, _, dist_p in visible_objects:
                if dist_p > max_d:
                    continue
                s_pass.set_bind_group(1, drawable.bindings)
                s_pass.set_vertex_buffer(0, drawable.vertices)
                s_pass.set_index_buffer(drawable.indices, "uint32")
                s_pass.draw_indexed(len(drawable.part.indexes))
            s_pass.end()

        hdr_view = self.hdr.create_view()
        vel_view = self.velocity.create_view()
        depth_view = self.depth.create_view()

        # Half-Resolution Volumetric Anvil Clouds (with temporal reprojection)
        cw, ch = max(1, width // 2), max(1, height // 2)
        if self.clouds_pipe and self.clouds_comp_pipe:
            c_arr = np.concatenate((
                inverse.T.ravel(),
                np.array((*eye, weather[0]), dtype=np.float32),
                np.array(sun, dtype=np.float32),
                np.array((wind_speed, weather[1], float(self.frame_index % 64), float(self.ultra_mode)), dtype=np.float32),
            ))
            self.queue.write_buffer(self.clouds_buf, 0, c_arr.astype(np.float32))
            c_pass = encoder.begin_render_pass(color_attachments=[{
                "view": self.clouds_curr.create_view(), "load_op": "clear", "store_op": "store", "clear_value": (0, 0, 0, 1),
            }])
            c_pass.set_pipeline(self.clouds_pipe)
            c_pass.set_bind_group(0, self.device.create_bind_group(
                layout=self.clouds_layout, entries=[
                    {"binding": 0, "resource": {"buffer": self.clouds_buf}},
                    {"binding": 1, "resource": self.clouds_prev.create_view()},
                    {"binding": 2, "resource": self.linear_clamp},
                ],
            ))
            c_pass.draw(3)
            c_pass.end()
            encoder.copy_texture_to_texture(
                {"texture": self.clouds_curr}, {"texture": self.clouds_prev}, (cw, ch, 1)
            )

        # Main Sol 6.2 Sky + Cloud Composite onto HDR target
        sky_pass = encoder.begin_render_pass(color_attachments=[{
            "view": hdr_view, "load_op": "clear", "store_op": "store", "clear_value": (0.04, 0.14, 0.32, 1.0),
        }])
        sky_pass.set_pipeline(self.sky_pipe)
        sky_pass.set_bind_group(0, self.sky_bind)
        sky_pass.draw(3)
        if self.clouds_comp_pipe:
            sky_pass.set_pipeline(self.clouds_comp_pipe)
            sky_pass.set_bind_group(0, self.device.create_bind_group(
                layout=self.clouds_layout, entries=[
                    {"binding": 0, "resource": {"buffer": self.clouds_buf}},
                    {"binding": 1, "resource": self.clouds_curr.create_view()},
                    {"binding": 2, "resource": self.linear_clamp},
                ],
            ))
            sky_pass.draw(3)
        sky_pass.end()

        # Main PBR Geometry Pass
        geo_pass = encoder.begin_render_pass(
            color_attachments=[
                {"view": hdr_view, "load_op": "load", "store_op": "store"},
                {"view": vel_view, "load_op": "clear", "store_op": "store", "clear_value": (0.0, 0.0, 0.0, 0.0)},
            ],
            depth_stencil_attachment={
                "view": depth_view, "depth_clear_value": 1.0, "depth_load_op": "clear", "depth_store_op": "store",
            },
        )
        geo_pass.set_bind_group(0, self.scene_bind)
        current_double = None
        for drawable, double_sided, _ in visible_objects:
            if double_sided != current_double:
                geo_pass.set_pipeline(self.surface_twosided if double_sided else self.surface_solid)
                current_double = double_sided
            geo_pass.set_bind_group(1, drawable.bindings)
            geo_pass.set_vertex_buffer(0, drawable.vertices)
            geo_pass.set_index_buffer(drawable.indices, "uint32")
            geo_pass.draw_indexed(len(drawable.part.indexes))
        geo_pass.end()

        # GPU Compute Indirect Grass Pass (shadowless, sunlit SSS + rotor/car wash flattening)
        if active_grass:
            g_arr = np.concatenate((
                vp.T.ravel(),
                np.array((*eye, weather[0]), dtype=np.float32),
                np.array(sun, dtype=np.float32),
                np.array((wind_speed, weather[1], max_grass_dist, float(grass_seg)), dtype=np.float32),
                np.array((player_pos[0] - weather[2], player_pos[1], player_pos[2] - weather[3], 8.5), dtype=np.float32),
            ))
            self.queue.write_buffer(self.grass_scene_buf, 0, g_arr.astype(np.float32))
            grass_pass = encoder.begin_render_pass(
                color_attachments=[{"view": hdr_view, "load_op": "load", "store_op": "store"}],
                depth_stencil_attachment={"view": depth_view, "depth_load_op": "load", "depth_store_op": "store"},
            )
            grass_pass.set_pipeline(self.grass_render_pipe)
            grass_pass.set_vertex_buffer(0, grass_vb)
            grass_pass.set_index_buffer(grass_ib, "uint32")
            for gc in active_grass:
                grass_pass.set_bind_group(0, self.device.create_bind_group(
                    layout=self.grass_render_layout, entries=[
                        {"binding": 0, "resource": {"buffer": self.grass_scene_buf}},
                        {"binding": 1, "resource": {"buffer": gc.vis_buf}},
                    ],
                ))
                grass_pass.draw_indexed_indirect(gc.ind_buf, 0)
            grass_pass.end()

        # Radial Clipmap Ocean Water Surface Pass
        if self.water_pipe:
            water_data = np.concatenate((
                vp.T.ravel(), inverse.T.ravel(),
                np.array((*eye, weather[0]), dtype=np.float32),
                np.array(sun, dtype=np.float32),
                np.array((wind_speed, weather[1], water_clarity, swell_morph), dtype=np.float32),
                np.array((weather[2], 0.0, weather[3], water_level), dtype=np.float32),
                np.array((player_pos[0] - weather[2], player_pos[2] - weather[3], 160.0, float(self.pop_enabled)), dtype=np.float32),
                np.array(CASCADE_SIZES, dtype=np.float32),
            ))
            self.queue.write_buffer(self.water_buf, 0, water_data.astype(np.float32))
            wake_curr_view = self.wake_textures[(self.wake_idx + 1) % 3].create_view()
            w_bg = self.device.create_bind_group(
                layout=self.water_layout,
                entries=[
                    {"binding": 0, "resource": {"buffer": self.water_buf}},
                    {"binding": 1, "resource": self.linear_repeat},
                    {"binding": 2, "resource": self.linear_clamp},
                    {"binding": 3, "resource": self.ocean_disp[0].create_view()},
                    {"binding": 4, "resource": self.ocean_disp[1].create_view()},
                    {"binding": 5, "resource": self.ocean_disp[2].create_view()},
                    {"binding": 6, "resource": self.ocean_disp[3].create_view()},
                    {"binding": 7, "resource": self.ocean_grad[0].create_view()},
                    {"binding": 8, "resource": self.ocean_grad[1].create_view()},
                    {"binding": 9, "resource": self.ocean_grad[2].create_view()},
                    {"binding": 10, "resource": self.ocean_grad[3].create_view()},
                    {"binding": 11, "resource": wake_curr_view},
                    {"binding": 12, "resource": self.white.create_view()},
                    {"binding": 13, "resource": self.env_sky_view},
                    {"binding": 14, "resource": self.white.create_view()},
                ],
            )
            w_pass = encoder.begin_render_pass(
                color_attachments=[{"view": hdr_view, "load_op": "load", "store_op": "store"}],
                depth_stencil_attachment={"view": depth_view, "depth_load_op": "load", "depth_store_op": "store"},
            )
            w_pass.set_pipeline(self.water_pipe)
            w_pass.set_bind_group(0, w_bg)
            w_pass.set_vertex_buffer(0, self.water_vbuf)
            w_pass.set_index_buffer(self.water_ibuf, "uint32")
            w_pass.draw_indexed(self.water_icount)
            w_pass.end()

        # Radiance Cascades GI Pass
        active_hdr = self.hdr
        if self.gi_pipe:
            gi_data = np.concatenate((
                inverse.T.ravel(),
                np.array((1.0 / width, 1.0 / height, 1.2, 1.15, 1.0 if self.pop_enabled else 0.45, sun[1], 0.0, 0.0), dtype=np.float32),
            ))
            self.queue.write_buffer(self.gi_buf, 0, gi_data.astype(np.float32))
            gi_bg = self.device.create_bind_group(
                layout=self.gi_layout,
                entries=[
                    {"binding": 0, "resource": {"buffer": self.gi_buf}},
                    {"binding": 1, "resource": active_hdr.create_view()},
                    {"binding": 2, "resource": depth_view},
                    {"binding": 3, "resource": self.linear_clamp},
                ],
            )
            gi_pass = encoder.begin_render_pass(color_attachments=[{
                "view": self.hdr_gi.create_view(), "load_op": "clear", "store_op": "store", "clear_value": (0, 0, 0, 1),
            }])
            gi_pass.set_pipeline(self.gi_pipe)
            gi_pass.set_bind_group(0, gi_bg)
            gi_pass.draw(3)
            gi_pass.end()
            active_hdr = self.hdr_gi

        # TAA Pass
        if self.taa_pipe:
            self.queue.write_buffer(self.taa_buf, 0, np.array((1.0 / width, 1.0 / height, 0.14, 0.0), dtype=np.float32))
            taa_bg = self.device.create_bind_group(
                layout=self.taa_layout,
                entries=[
                    {"binding": 0, "resource": {"buffer": self.taa_buf}},
                    {"binding": 1, "resource": active_hdr.create_view()},
                    {"binding": 2, "resource": self.taa_history.create_view()},
                    {"binding": 3, "resource": vel_view},
                    {"binding": 4, "resource": self.linear_clamp},
                ],
            )
            taa_pass = encoder.begin_render_pass(color_attachments=[{
                "view": self.hdr_taa.create_view(), "load_op": "clear", "store_op": "store", "clear_value": (0, 0, 0, 1),
            }])
            taa_pass.set_pipeline(self.taa_pipe)
            taa_pass.set_bind_group(0, taa_bg)
            taa_pass.draw(3)
            taa_pass.end()
            encoder.copy_texture_to_texture(
                {"texture": self.hdr_taa}, {"texture": self.taa_history}, (width, height, 1)
            )
            active_hdr = self.hdr_taa

        # Auto-Exposure Compute Pass
        if self.exp_hist_pipe and self.exp_avg_pipe:
            exp_arr = np.zeros(8, dtype=np.float32)
            exp_arr[0] = -4.0
            exp_arr[1] = 1.0 / 12.0
            exp_arr[2] = min(0.05, max(0.004, dt))
            exp_arr[3] = 0.8
            exp_arr[4] = 1.8
            exp_arr.view(np.uint32)[5] = width * height
            self.queue.write_buffer(self.exp_buf, 0, exp_arr.tobytes())

            exp_bg = self.device.create_bind_group(
                layout=self.exp_layout,
                entries=[
                    {"binding": 0, "resource": {"buffer": self.exp_buf}},
                    {"binding": 1, "resource": active_hdr.create_view()},
                    {"binding": 2, "resource": {"buffer": self.histogram_buf}},
                    {"binding": 3, "resource": {"buffer": self.exposure_buf}},
                ],
            )
            h_pass = encoder.begin_compute_pass()
            h_pass.set_pipeline(self.exp_hist_pipe)
            h_pass.set_bind_group(0, exp_bg)
            h_pass.dispatch_workgroups(max(1, width // 16), max(1, height // 16), 1)
            h_pass.end()

            a_pass = encoder.begin_compute_pass()
            a_pass.set_pipeline(self.exp_avg_pipe)
            a_pass.set_bind_group(0, exp_bg)
            a_pass.dispatch_workgroups(1, 1, 1)
            a_pass.end()

        # 6-Mip Dual-Filtering Bloom (each mip gets its own uniform buffer)
        bloom_view = self.bloom_mips[0].create_view()
        if self.bloom_prefilter and self.bloom_down and self.bloom_up:
            self.queue.write_buffer(self.bloom_prefilter_buf, 0, np.array((1.0 / width, 1.0 / height, 1.35, 0.28), dtype=np.float32))
            bp_bg = self.device.create_bind_group(
                layout=self.bloom_layout,
                entries=[
                    {"binding": 0, "resource": {"buffer": self.bloom_prefilter_buf}},
                    {"binding": 1, "resource": active_hdr.create_view()},
                    {"binding": 2, "resource": self.linear_clamp},
                ],
            )
            bp_pass = encoder.begin_render_pass(color_attachments=[{
                "view": self.bloom_mips[0].create_view(), "load_op": "clear", "store_op": "store", "clear_value": (0, 0, 0, 1),
            }])
            bp_pass.set_pipeline(self.bloom_prefilter)
            bp_pass.set_bind_group(0, bp_bg)
            bp_pass.draw(3)
            bp_pass.end()

            for m in range(1, len(self.bloom_mips)):
                src_w, src_h, _ = self.bloom_mips[m - 1].size
                self.queue.write_buffer(self.bloom_down_bufs[m], 0, np.array((1.0 / src_w, 1.0 / src_h, 1.35, 0.28), dtype=np.float32))
                bd_bg = self.device.create_bind_group(
                    layout=self.bloom_layout,
                    entries=[
                        {"binding": 0, "resource": {"buffer": self.bloom_down_bufs[m]}},
                        {"binding": 1, "resource": self.bloom_mips[m - 1].create_view()},
                        {"binding": 2, "resource": self.linear_clamp},
                    ],
                )
                bd_pass = encoder.begin_render_pass(color_attachments=[{
                    "view": self.bloom_mips[m].create_view(), "load_op": "clear", "store_op": "store", "clear_value": (0, 0, 0, 1),
                }])
                bd_pass.set_pipeline(self.bloom_down)
                bd_pass.set_bind_group(0, bd_bg)
                bd_pass.draw(3)
                bd_pass.end()

            for m in range(len(self.bloom_mips) - 1, 0, -1):
                src_w, src_h, _ = self.bloom_mips[m].size
                self.queue.write_buffer(self.bloom_up_bufs[m], 0, np.array((1.0 / src_w, 1.0 / src_h, 1.35, 0.28), dtype=np.float32))
                bu_bg = self.device.create_bind_group(
                    layout=self.bloom_layout,
                    entries=[
                        {"binding": 0, "resource": {"buffer": self.bloom_up_bufs[m]}},
                        {"binding": 1, "resource": self.bloom_mips[m].create_view()},
                        {"binding": 2, "resource": self.linear_clamp},
                    ],
                )
                bu_pass = encoder.begin_render_pass(color_attachments=[{
                    "view": self.bloom_mips[m - 1].create_view(), "load_op": "clear", "store_op": "store", "clear_value": (0, 0, 0, 1),
                }])
                bu_pass.set_pipeline(self.bloom_up)
                bu_pass.set_bind_group(0, bu_bg)
                bu_pass.draw(3)
                bu_pass.end()

        # 0.25x Volumetric God Rays
        rays_view = self.god_rays_tex.create_view()
        if self.rays_pipe:
            sun_clip = vp @ np.array((*sun[:3], 0.0), dtype=np.float32)
            visible = 1.0 if sun_clip[3] > 0.01 and sun[1] > 0.01 else 0.0
            sun_uv = (
                (sun_clip[0] / max(abs(sun_clip[3]), 1e-4)) * 0.5 + 0.5,
                0.5 - (sun_clip[1] / max(abs(sun_clip[3]), 1e-4)) * 0.5,
            )
            self.queue.write_buffer(self.rays_buf, 0, np.array(
                (*sun_uv, 0.88, 0.045, 0.94, 0.35, visible, 0.0), dtype=np.float32
            ))
            r_bg = self.device.create_bind_group(
                layout=self.rays_layout,
                entries=[
                    {"binding": 0, "resource": {"buffer": self.rays_buf}},
                    {"binding": 1, "resource": depth_view},
                    {"binding": 2, "resource": self.linear_clamp},
                ],
            )
            r_pass = encoder.begin_render_pass(color_attachments=[{
                "view": rays_view, "load_op": "clear", "store_op": "store", "clear_value": (0, 0, 0, 1),
            }])
            r_pass.set_pipeline(self.rays_pipe)
            r_pass.set_bind_group(0, r_bg)
            r_pass.draw(3)
            r_pass.end()

        # Final GTA 6 Color Grade -> Swapchain (single-pass sRGB)
        grade_data = np.array((
            1.0 / width, 1.0 / height, 1.55, 1.35, 1.52, 1.30, float(self.pop_enabled), 0.0
        ), dtype=np.float32)
        self.queue.write_buffer(self.grade_buf, 0, grade_data)
        grade_bg = self.device.create_bind_group(
            layout=self.grade_layout,
            entries=[
                {"binding": 0, "resource": {"buffer": self.grade_buf}},
                {"binding": 1, "resource": active_hdr.create_view()},
                {"binding": 2, "resource": bloom_view},
                {"binding": 3, "resource": rays_view},
                {"binding": 4, "resource": {"buffer": self.exposure_buf}},
                {"binding": 5, "resource": self.linear_clamp},
            ],
        )
        frame = self.context.get_current_texture()
        display = encoder.begin_render_pass(color_attachments=[{
            "view": frame.create_view(), "load_op": "clear", "store_op": "store", "clear_value": (0, 0, 0, 1),
        }])
        display.set_pipeline(self.grade_pipe)
        display.set_bind_group(0, grade_bg)
        display.draw(3)
        display.end()

        self.queue.submit([encoder.finish()])
        self.prev_view_proj = vp

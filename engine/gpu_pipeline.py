"""Native swapchain, linear HDR scene, and final display transfer."""

from dataclasses import dataclass
from io import BytesIO
import logging

import numpy as np
from PIL import Image
import wgpu

from engine.paths import ROOT

LOG = logging.getLogger(__name__)
SCENE_SIZE = 176
MODEL_SIZE = 112
DEPTH_FORMAT = "depth32float"
HDR_FORMAT = "rgba16float"
VERTEX_LAYOUT = {
    "array_stride": 44,
    "step_mode": "vertex",
    "attributes": [
        {"shader_location": index, "offset": offset, "format": fmt}
        for index, (offset, fmt) in enumerate([
            (0, "float32x3"), (12, "float32x3"), (24, "float32x2"), (32, "float32x3")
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

    def close(self):
        self.vertices.destroy()
        self.indices.destroy()
        self.uniform.destroy()


class Pipeline:
    def __init__(self, canvas):
        self.canvas = canvas
        self.adapter = wgpu.gpu.request_adapter_sync(power_preference="high-performance", canvas=canvas)
        self.device = self.adapter.request_device_sync(label="GT 1:1")
        self.queue = self.device.queue
        self.context = canvas.get_context("wgpu")
        self.target_format = self.context.get_preferred_format(self.adapter)
        self.context.configure(device=self.device, format=self.target_format)
        self.size = (0, 0)
        self.hdr = self.depth = None
        self.render_scale = 1.
        self.antialias = True
        self.grade_settings = self.buffer(16)
        self.grade_sampler = self.device.create_sampler(mag_filter="linear",min_filter="linear")
        self.textures = {}
        self.scene = self.buffer(SCENE_SIZE)
        gpu = self.device
        shader = self.shader("surface_pbr.wgsl")
        grade = self.shader("color_grade.wgsl")
        scene_layout = gpu.create_bind_group_layout(entries=[{
            "binding": 0, "visibility": wgpu.ShaderStage.VERTEX | wgpu.ShaderStage.FRAGMENT,
            "buffer": {"type": "uniform"},
        }])
        self.scene_bind = gpu.create_bind_group(layout=scene_layout, entries=[
            {"binding": 0, "resource": {"buffer": self.scene}}
        ])
        self.model_layout = gpu.create_bind_group_layout(entries=[
            {"binding": 0, "visibility": wgpu.ShaderStage.VERTEX | wgpu.ShaderStage.FRAGMENT,
             "buffer": {"type": "uniform"}},
            {"binding": 1, "visibility": wgpu.ShaderStage.FRAGMENT, "sampler": {"type": "filtering"}},
            *({"binding": i, "visibility": wgpu.ShaderStage.FRAGMENT, "texture": {"sample_type": "float"}}
              for i in range(2, 5)),
        ])
        self.surface = gpu.create_render_pipeline(
            label="PBR scene",
            layout=gpu.create_pipeline_layout(bind_group_layouts=[scene_layout, self.model_layout]),
            vertex={"module": shader, "entry_point": "vertex", "buffers": [VERTEX_LAYOUT]},
            primitive={"topology": "triangle-list", "cull_mode": "none"},
            depth_stencil={"format": DEPTH_FORMAT, "depth_write_enabled": True, "depth_compare": "less"},
            fragment={"module": shader, "entry_point": "shade", "targets": [{"format": HDR_FORMAT}]},
        )
        self.sky = gpu.create_render_pipeline(
            label="Sky",
            layout=gpu.create_pipeline_layout(bind_group_layouts=[scene_layout]),
            vertex={"module": shader, "entry_point": "sky_vertex"},
            fragment={"module": shader, "entry_point": "sky_shade", "targets": [{"format": HDR_FORMAT}]},
        )
        self.grade = gpu.create_render_pipeline(
            label="Display conversion", layout="auto",
            vertex={"module": grade, "entry_point": "vertex"},
            fragment={"module": grade, "entry_point": "fragment",
                      "constants": {"gamma_encode": not self.target_format.endswith("-srgb")},
                      "targets": [{"format": self.target_format}]},
        )
        self.sampler = gpu.create_sampler(address_mode_u="repeat", address_mode_v="repeat",
                                          mag_filter="linear", min_filter="linear", mipmap_filter="linear", max_anisotropy=8)
        self.white = self.image(None, True, (255, 255, 255, 255))
        self.flat_normal = self.image(None, False, (128, 128, 255, 255))

    def shader(self, name):
        source = (ROOT / "shaders" / name).read_text(encoding="utf-8")
        try:
            return self.device.create_shader_module(label=name, code=source)
        except wgpu.GPUError:
            LOG.exception("Could not compile %s", name)
            raise

    def buffer(self, size):
        return self.device.create_buffer(size=size, usage=wgpu.BufferUsage.UNIFORM | wgpu.BufferUsage.COPY_DST)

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
            self.queue.write_texture({"texture": texture, "mip_level": level}, image.tobytes(),
                                     {"bytes_per_row": width * 4, "rows_per_image": height}, (width, height, 1))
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
        entries = [{"binding": 0, "resource": {"buffer": uniform}},
                   {"binding": 1, "resource": self.sampler}]
        image_keys = []
        for slot, (data, srgb, fallback) in enumerate([
            (material.albedo, True, self.white), (material.normal, False, self.flat_normal),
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
        if self.hdr is not None:
            self.hdr.destroy()
            self.depth.destroy()
        self.size = size
        extent = (*size, 1)
        render = wgpu.TextureUsage.RENDER_ATTACHMENT
        sample = wgpu.TextureUsage.TEXTURE_BINDING
        self.hdr = self.device.create_texture(size=extent, format=HDR_FORMAT, usage=render | sample)
        self.depth = self.device.create_texture(size=extent, format=DEPTH_FORMAT, usage=render)
        self.grade_bind = self.device.create_bind_group(layout=self.grade.get_bind_group_layout(0), entries=[
            {"binding": 0, "resource": self.hdr.create_view()},
            {"binding": 1, "resource": self.grade_sampler},
            {"binding": 2, "resource": {"buffer":self.grade_settings}},
        ])

    def draw(self, view_projection, eye, sun, weather, objects, menu_backdrop=False, quick_preview=False, showroom=False):
        width, height = self.canvas.get_physical_size()
        if min(width,height) <= 0:
            return
        limit = self.device.limits["max-texture-dimension-2d"]
        render_scale = min(.72,self.render_scale) if quick_preview else self.render_scale
        factor = min(render_scale,limit/max(width,height), (8294400/(width*height))**.5)
        if not menu_backdrop or self.hdr is None:
            self.resize((1,1) if menu_backdrop else (max(1,round(width*factor)),max(1,round(height*factor))))
        self.queue.write_buffer(self.grade_settings,0,np.array((self.antialias,menu_backdrop,width/height,weather[0]),dtype=np.float32))
        inverse = np.linalg.inv(view_projection)
        world = np.concatenate((view_projection.T.ravel(), inverse.T.ravel(), (*eye,2 if showroom else 1), sun, weather))
        self.queue.write_buffer(self.scene, 0, world.astype(np.float32))
        for drawable, transform, paint in objects:
            mat = drawable.part.material
            data = np.concatenate((transform.T.ravel(), paint if paint is not None and mat.paint else mat.color,
                                   (mat.roughness,mat.metalness,mat.clearcoat,mat.alpha_cutoff),
                                   (mat.normal is not None,mat.orm is not None,mat.water,drawable.part.name=="showroom-floor")))
            self.queue.write_buffer(drawable.uniform, 0, data.astype(np.float32))
        frame = self.context.get_current_texture()
        encoder = self.device.create_command_encoder()
        if not menu_backdrop:
            hdr_view = self.hdr.create_view()
            attachment = {"view": hdr_view, "load_op": "clear", "store_op": "store",
                          "clear_value": (0.02,0.06,0.11,1)}
            sky = encoder.begin_render_pass(color_attachments=[attachment])
            sky.set_pipeline(self.sky)
            sky.set_bind_group(0,self.scene_bind)
            sky.draw(3)
            sky.end()
            scene = encoder.begin_render_pass(color_attachments=[{**attachment, "load_op": "load"}],
                depth_stencil_attachment={"view": self.depth.create_view(), "depth_clear_value": 1,
                                          "depth_load_op": "clear", "depth_store_op": "store"})
            scene.set_pipeline(self.surface)
            scene.set_bind_group(0,self.scene_bind)
            for drawable, _, _ in objects:
                scene.set_bind_group(1,drawable.bindings)
                scene.set_vertex_buffer(0,drawable.vertices)
                scene.set_index_buffer(drawable.indices,"uint32")
                scene.draw_indexed(len(drawable.part.indexes))
            scene.end()
        display = encoder.begin_render_pass(color_attachments=[{
            "view": frame.create_view(), "load_op": "clear", "store_op": "store", "clear_value": (0,0,0,1),
        }])
        display.set_pipeline(self.grade)
        display.set_bind_group(0,self.grade_bind)
        display.draw(3)
        display.end()
        self.queue.submit([encoder.finish()])

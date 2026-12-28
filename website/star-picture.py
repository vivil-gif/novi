import bpy, math, sys
out, mode = sys.argv[-2], sys.argv[-1]
bpy.ops.wm.read_factory_settings(use_empty=True)
sc = bpy.context.scene
def mat(name, rgb, rough=.4, coat=0, sss=0):
    m = bpy.data.materials.new(name); m.use_nodes = True; b = m.node_tree.nodes['Principled BSDF']
    b.inputs['Base Color'].default_value = (*[(c/255/12.92 if c/255 <= .04045 else ((c/255+.055)/1.055)**2.4) for c in rgb], 1); b.inputs['Roughness'].default_value = rough
    b.inputs['Coat Weight'].default_value = coat; b.inputs['Subsurface Weight'].default_value = sss; return m
def put(o, m): o.data.materials.clear(); o.data.materials.append(m); return o
def ball(p, r, m, s=(1,1,1)):
    bpy.ops.mesh.primitive_uv_sphere_add(segments=64, ring_count=32, radius=r, location=p); o = bpy.context.object; o.scale = s; bpy.ops.object.shade_smooth(); return put(o, m)
cu = bpy.data.curves.new('star', 'CURVE'); cu.dimensions = '2D'; cu.fill_mode = 'BOTH'; cu.extrude = .16
sp = cu.splines.new('POLY'); sp.points.add(9)
for i in range(10):
    a = math.radians(i*36+90); r = 1.0 if i % 2 == 0 else .6; sp.points[i].co = (r*math.cos(a), r*math.sin(a), 0, 1)
sp.use_cyclic_u = True
star = bpy.data.objects.new('star', cu); sc.collection.objects.link(star)
bpy.context.view_layer.objects.active = star; star.select_set(True); bpy.ops.object.convert(target='MESH'); star = bpy.context.object
r = star.modifiers.new('r', 'REMESH'); r.mode = 'VOXEL'; r.voxel_size = .03
s = star.modifiers.new('s', 'SMOOTH'); s.iterations = 90; s.factor = .5
d = star.modifiers.new('d', 'DISPLACE'); d.strength = .16; d.mid_level = 0
s2 = star.modifiers.new('s2', 'SMOOTH'); s2.iterations = 14
for m_ in list(star.modifiers): bpy.ops.object.modifier_apply(modifier=m_.name)
bpy.ops.object.shade_smooth(); put(star, mat('blue', (70, 138, 255), .28, .5, .05))
root = bpy.data.objects.new('root', None); sc.collection.objects.link(root)
star.rotation_euler = (math.pi/2, 0, 0); star.parent = root
dg = bpy.context.evaluated_depsgraph_get(); bpy.context.view_layer.update()
front = min((star.matrix_world @ v.co).y for v in star.data.vertices)
low = min((star.matrix_world @ v.co).z for v in star.data.vertices); root.location.z = -low; root.rotation_euler = (0, math.radians(3), math.radians(-14))
bpy.ops.mesh.primitive_plane_add(size=30, location=(0, 0, 0)); put(bpy.context.object, mat('table', (255, 176, 120), .5))
bpy.ops.mesh.primitive_plane_add(size=40, location=(0, 5, 0), rotation=(math.pi/2, 0, 0)); put(bpy.context.object, mat('wall', (255, 128, 128), .9))
ball((-1.9, 2.0, .62), .62, mat('yellow', (255, 208, 70), .35, .3)); ball((2.2, 2.6, .85), .85, mat('teal', (60, 190, 170), .35, .3)); ball((1.45, .75, .24), .24, mat('red', (235, 70, 80), .3, .4)); ball((-1.3, .2, .16), .16, mat('cream', (255, 240, 214), .3, .4))
bpy.ops.mesh.primitive_cube_add(size=1, location=(-2.9, 3.2, .8), rotation=(0, 0, .5)); c = bpy.context.object; c.scale = (1.3, 1.3, 1.6); b = c.modifiers.new('b', 'BEVEL'); b.width = .12; b.segments = 6; put(c, mat('lilac', (170, 130, 235), .4))
def area(p, size, power, aim=(0, 0, .8), col=(1, 1, 1)):
    l = bpy.data.lights.new('l', 'AREA'); l.size = size; l.energy = power; l.color = col; o = bpy.data.objects.new('l', l); sc.collection.objects.link(o); o.location = p
    t = bpy.data.objects.new('t', None); sc.collection.objects.link(t); t.location = aim; k = o.constraints.new('TRACK_TO'); k.target = t; k.track_axis = 'TRACK_NEGATIVE_Z'; k.up_axis = 'UP_Y'
area((-3.5, -3.5, 5), 3, 420, col=(1, .96, .9)); area((4, -3, 3), 4, 130, col=(.85, .92, 1)); area((0, 3.5, 5), 3, 260, (0, 5, 1.5))
sc.world = bpy.data.worlds.new('w'); sc.world.use_nodes = True; sc.world.node_tree.nodes['Background'].inputs[0].default_value = (.9, .93, 1, 1); sc.world.node_tree.nodes['Background'].inputs[1].default_value = .35
cam = bpy.data.objects.new('cam', bpy.data.cameras.new('cam')); sc.collection.objects.link(cam); cam.location = (.35, -6.6, 1.75); sc.camera = cam
aim = bpy.data.objects.new('aim', None); sc.collection.objects.link(aim); aim.location = (0, 0, .92); k = cam.constraints.new('TRACK_TO'); k.target = aim; k.track_axis = 'TRACK_NEGATIVE_Z'; k.up_axis = 'UP_Y'
cam.data.lens = 72; cam.data.dof.use_dof = True; cam.data.dof.focus_object = aim; cam.data.dof.focus_distance = 6.5; cam.data.dof.aperture_fstop = .55
sc.view_settings.view_transform = 'Standard'; sc.render.filepath = out
if mode == 'still':
    sc.render.engine = 'CYCLES'; sc.cycles.samples = 220; sc.cycles.use_denoising = True
    try:
        p = bpy.context.preferences.addons['cycles'].preferences; p.compute_device_type = 'OPTIX'; p.get_devices()
        for q in p.devices: q.use = q.type == 'OPTIX'
        sc.cycles.device = 'GPU'
    except Exception as e: print('cpu', e)
    sc.render.resolution_x, sc.render.resolution_y = 1800, 1350; bpy.ops.render.render(write_still=True)
else:
    engines = [e.identifier for e in bpy.types.RenderSettings.bl_rna.properties['engine'].enum_items]; sc.render.engine = 'BLENDER_EEVEE' if 'BLENDER_EEVEE' in engines else 'BLENDER_EEVEE_NEXT'
    sc.eevee.taa_render_samples = 16; sc.render.resolution_x, sc.render.resolution_y = 1280, 720; sc.render.fps = 24; sc.frame_start, sc.frame_end = 1, 144; cam.data.lens = 58
    sc.render.image_settings.file_format = 'JPEG'; sc.render.image_settings.quality = 94
    z = root.location.z
    for f in range(1, 145, 4):
        u = f/24; h = abs(math.sin(u*math.pi/1.5)); root.location.z = z + .45*h; root.keyframe_insert('location', frame=f)
        root.rotation_euler = (0, math.radians(8*math.sin(u*math.pi/1.5)), math.radians(-14+22*math.sin(u*math.pi/3))); root.keyframe_insert('rotation_euler', frame=f)
    bpy.ops.render.render(animation=True)

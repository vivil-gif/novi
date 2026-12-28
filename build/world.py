# Draws NOVI's little world for the settings window and the website: the star, its moon, the clouds and the charms.
#   blender -b --factory-startup -P build/world.py -- <folder> [names]      Then build/world.mjs makes the small pictures.
import bpy, math, random, sys
args = sys.argv[sys.argv.index('--')+1:]; out, only = args[0], args[1:]
lin = lambda c: c/255/12.92 if c/255 <= .04045 else ((c/255+.055)/1.055)**2.4
BLUE, MOON, CLOUD, NIGHT, INK, CREAM, BLUSH, LILAC = (92, 148, 255), (255, 214, 140), (196, 210, 255), (52, 74, 150), (16, 25, 62), (255, 240, 214), (247, 164, 190), (150, 140, 240)
def reset():
    global sc
    bpy.ops.wm.read_factory_settings(use_empty=True); sc = bpy.context.scene
def mat(rgb, rough=.4, coat=.3, sss=0, glow=0, glass=0):
    m = bpy.data.materials.new('m'); m.use_nodes = True; b = m.node_tree.nodes['Principled BSDF']; col = (*map(lin, rgb), 1)
    for k, v in {'Base Color': col, 'Roughness': rough, 'Coat Weight': coat, 'Subsurface Weight': sss, 'Emission Color': col, 'Emission Strength': glow, 'Transmission Weight': glass}.items(): b.inputs[k].default_value = v
    if glass: b.inputs['IOR'].default_value = 1.12
    return m
def put(o, m): o.data.materials.clear(); o.data.materials.append(m); return o
def smooth(o): bpy.context.view_layer.objects.active = o; o.select_set(True); bpy.ops.object.shade_smooth(); return o
def under(o, p): o.parent = p; return o
def empty(p=(0, 0, 0), parent=None):
    e = bpy.data.objects.new('e', None); sc.collection.objects.link(e); e.location = p; e.parent = parent; return e
def ball(p, r, m, s=(1, 1, 1), parent=None):
    bpy.ops.mesh.primitive_uv_sphere_add(segments=64, ring_count=32, radius=r, location=p); o = bpy.context.object; o.scale = s; smooth(o); o.parent = parent; return put(o, m)
def tube(p, r, h, m, parent=None, rot=(0, 0, 0), top=None, bevel=.03):
    bpy.ops.mesh.primitive_cone_add(radius1=r, radius2=r if top is None else top, depth=h, vertices=96, location=p, rotation=rot); o = bpy.context.object
    b = o.modifiers.new('b', 'BEVEL'); b.width = bevel; b.segments = 5; b.limit_method = 'ANGLE'; smooth(o); o.parent = parent; return put(o, m)
def ring(p, R, r, m, parent=None, rot=(0, 0, 0)):
    bpy.ops.mesh.primitive_torus_add(major_radius=R, minor_radius=r, major_segments=96, minor_segments=32, location=p, rotation=rot); o = smooth(bpy.context.object); o.parent = parent; return put(o, m)
def box(p, s, m, parent=None, rot=(0, 0, 0), bevel=.12):
    bpy.ops.mesh.primitive_cube_add(size=1, location=p, rotation=rot); o = bpy.context.object; o.scale = s; bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    b = o.modifiers.new('b', 'BEVEL'); b.width = bevel; b.segments = 8; smooth(o); o.parent = parent; return put(o, m)
def puffy(points, m, parent=None, depth=.16, puff=.16, soft=90, voxel=.03):
    """A flat outline blown up into a soft toy, facing the camera."""
    cu = bpy.data.curves.new('p', 'CURVE'); cu.dimensions = '2D'; cu.fill_mode = 'BOTH'; cu.extrude = depth; sp = cu.splines.new('POLY'); sp.points.add(len(points)-1)
    for q, (x, y) in zip(sp.points, points): q.co = (x, y, 0, 1)
    sp.use_cyclic_u = True; o = bpy.data.objects.new('p', cu); sc.collection.objects.link(o); bpy.ops.object.select_all(action='DESELECT'); bpy.context.view_layer.objects.active = o; o.select_set(True); bpy.ops.object.convert(target='MESH'); o = bpy.context.object
    r = o.modifiers.new('r', 'REMESH'); r.mode = 'VOXEL'; r.voxel_size = voxel; s = o.modifiers.new('s', 'SMOOTH'); s.iterations = soft; s.factor = .5
    d = o.modifiers.new('d', 'DISPLACE'); d.strength = puff; d.mid_level = 0; s2 = o.modifiers.new('t', 'SMOOTH'); s2.iterations = 14
    for x in list(o.modifiers): bpy.ops.object.modifier_apply(modifier=x.name)
    smooth(o); put(o, m); o.rotation_euler = (math.pi/2, 0, 0); o.parent = parent; return o
STAR = [((1 if i % 2 == 0 else .6)*math.cos(math.radians(i*36+90)), (1 if i % 2 == 0 else .6)*math.sin(math.radians(i*36+90))) for i in range(10)]
def crescent(R=1.5, k=.5, n=60):
    a = [(R*math.cos(t), R*math.sin(t)) for t in [math.radians(48+i*264/n) for i in range(n+1)]]; e = a[-1]; f = a[0]; cx = k*R; r = math.hypot(f[0]-cx, f[1]); t0 = math.atan2(e[1], e[0]-cx) % (2*math.pi); t1 = math.atan2(f[1], f[0]-cx) % (2*math.pi)
    return a + [(cx+r*math.cos(t0+(t1-t0)*i/n), r*math.sin(t0+(t1-t0)*i/n)) for i in range(1, n)]
def arc(cx, cz, rx, rz, a0, a1, w, y, m, parent):
    q = bpy.data.curves.new('l', 'CURVE'); q.dimensions = '3D'; q.bevel_depth = w; q.bevel_resolution = 6; p = q.splines.new('NURBS'); p.points.add(8); p.use_endpoint_u = True
    for i in range(9): a = math.radians(a0+i*(a1-a0)/8); p.points[i].co = (cx+rx*math.cos(a), y, cz+rz*math.sin(a), 1)
    o = bpy.data.objects.new('l', q); sc.collection.objects.link(o); put(o, m); o.parent = parent
    for e in (p.points[0].co, p.points[8].co): ball(e[:3], w, m, parent=parent)
def face(kind, y, parent, s=1):
    ink, white, pink = mat(INK, .2, .6), mat((255, 255, 255), .2, glow=.4), mat(BLUSH, .6, 0)
    e = empty((0, 0, 0), parent); e.scale = (s, 1, s)
    if kind == 'happy': arc(0, -.02, .15, .13, 205, 335, .024, y, ink, e); arc(-.24, .1, .085, .09, 20, 160, .022, y, ink, e); arc(.24, .1, .085, .09, 20, 160, .022, y, ink, e)
    if kind == 'sleep': arc(0, -.06, .07, .05, 200, 340, .02, y, ink, e); arc(-.24, .13, .1, .075, 200, 340, .022, y, ink, e); arc(.24, .13, .1, .075, 200, 340, .022, y, ink, e)
    if kind == 'wow':
        for x in (-.24, .24): ball((x, y-.005, .12), .115, ink, (1, .5, 1.25), e); ball((x+.036, y-.062, .185), .04, white, (1, .5, 1), e); ball((x-.034, y-.058, .06), .02, white, (1, .5, 1), e)
        ball((0, y-.01, -.13), .068, ink, (1, .4, 1.2), e)
    for x in (-.42, .42): ball((x, y+.012, -.05), .09, pink, (1.2, .3, .7), e)
def star(kind='happy', p=(0, 0, 0), s=1, rot=(0, 3, -12), rgb=BLUE, parent=None):
    r = empty(p, parent); r.scale = (s, s, s); r.rotation_euler = [math.radians(v) for v in rot]; o = puffy(STAR, mat(rgb, .28, .5, .05), r)
    if kind: face(kind, -max(v.co.z for v in o.data.vertices)+.015, r)
    return r
def spark(p, r, m=None, parent=None):
    o = puffy([((1 if i % 2 == 0 else .3)*math.cos(math.radians(i*45+90))*r, (1 if i % 2 == 0 else .3)*math.sin(math.radians(i*45+90))*r) for i in range(8)], m or mat(MOON, .3, .3, glow=.55), parent, r*.12, r*.04, 5, r*.05); o.location = p; return o
def tiny(p, s, rgb=MOON, glow=.45, rot=0, parent=None):
    o = puffy(STAR, mat(rgb, .3, .4, glow=glow), parent, soft=60, voxel=.05); o.location = p; o.scale = (s, s, s); o.rotation_euler = (math.pi/2, math.radians(rot), 0); return o
def cloud(blobs, rgb=CLOUD, p=(0, 0, 0), voxel=.05, soft=10, parent=None):
    bpy.ops.object.select_all(action='DESELECT'); os = []
    for (x, y, z, r) in blobs: bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=4, radius=r, location=(x, y, z)); os.append(bpy.context.object)
    for o in os: o.select_set(True)
    bpy.context.view_layer.objects.active = os[0]; bpy.ops.object.join(); o = bpy.context.object
    r = o.modifiers.new('r', 'REMESH'); r.mode = 'VOXEL'; r.voxel_size = voxel; s = o.modifiers.new('s', 'SMOOTH'); s.iterations = soft
    smooth(o); put(o, mat(rgb, .85, 0, .15)); o.parent = parent; e = o.location; o.location = (e[0]+p[0], e[1]+p[1], e[2]+p[2]); return o
def area(p, size, power, aim=(0, 0, 0), col=(1, 1, 1)):
    l = bpy.data.lights.new('l', 'AREA'); l.size = size; l.energy = power; l.color = col; o = bpy.data.objects.new('l', l); sc.collection.objects.link(o); o.location = p; track(o, aim)
def track(o, aim): k = o.constraints.new('TRACK_TO'); k.target = empty(aim); k.track_axis = 'TRACK_NEGATIVE_Z'; k.up_axis = 'UP_Y'
def shoot(name, w, h, wide, aim=(0, 0, 0), up=.35, light=1, samples=96):
    """Moonlight from the upper left, a warm lamp from the lower right, and night blue everywhere else."""
    k = wide/3; area((-3.4*k, -3.6*k, 4.6*k), 2.6*k, 330*k*k*light, aim, (.86, .92, 1)); area((3.8*k, -2.6*k, -.6*k), 2.5*k, 130*k*k*light, aim, (1, .74, .5)); area((2.2*k, 3.2*k, 3.2*k), 2*k, 260*k*k*light, aim, (.62, .72, 1))
    sc.world = bpy.data.worlds.new('w'); sc.world.use_nodes = True; b = sc.world.node_tree.nodes['Background']; b.inputs[0].default_value = (.36, .46, 1, 1); b.inputs[1].default_value = .55*light
    c = bpy.data.objects.new('c', bpy.data.cameras.new('c')); sc.collection.objects.link(c); c.data.lens = 85; c.data.sensor_width = 36; dist = wide*85/36; c.location = (aim[0], aim[1]-dist, aim[2]+dist*up*.35); track(c, aim); sc.camera = c
    sc.view_settings.view_transform = 'Standard'; sc.render.film_transparent = True; sc.render.engine = 'CYCLES'; sc.cycles.samples = samples; sc.cycles.use_denoising = True
    try:
        p = bpy.context.preferences.addons['cycles'].preferences; p.compute_device_type = 'OPTIX'; p.get_devices()
        for q in p.devices: q.use = q.type == 'OPTIX'
        sc.cycles.device = 'GPU'
    except Exception as e: print('cpu', e)
    sc.render.resolution_x, sc.render.resolution_y = w, h; sc.render.image_settings.color_mode = 'RGBA'; sc.render.filepath = f'{out}/{name}.png'; bpy.ops.render.render(write_still=True)

def bank(seed, rgb, tall=1.0):
    random.seed(seed); b = []
    for i in range(46): x = -7.6+i*15.2/45; b.append((x+random.uniform(-.15, .15), random.uniform(-.4, .7), -1.5+random.uniform(0, .5)*tall+.35*math.sin(x*1.1+seed)*tall, random.uniform(.55, 1.05)))
    for i in range(26): b.append((random.uniform(-7.6, 7.6), random.uniform(-1.3, -.5), -2.0+random.uniform(-.2, .3), random.uniform(.45, .8)))
    b += [(-7.6+i*15.2/20, 0, -3.1, 1.3) for i in range(21)]; cloud(b, rgb, voxel=.05, soft=34)
def d_star_happy(): star('happy'); shoot('star-happy', 900, 900, 2.7)
def d_star_wow(): star('wow', rot=(0, -6, -8)); shoot('star-wow', 900, 900, 2.7)
def wand(p, s, tilt, parent=None):
    e = empty(p, parent); e.scale = (s, s, s); e.rotation_euler = (0, math.radians(tilt), 0); tube((0, 0, -.55), .06, 1.5, mat(INK, .3, .6), e); tube((0, 0, .1), .066, .22, mat(CREAM, .35, .4), e); tube((0, 0, -1.22), .07, .16, mat(CREAM, .35, .4), e)
    o = puffy(STAR, mat(MOON, .28, .5, glow=.3), e, voxel=.04); o.scale = (.44, .44, .44); o.location = (0, 0, .58); return e
def d_star_wand(): star('happy', (-.25, 0, -.1), rot=(0, -8, -10)); wand((1.02, -.35, .25), .82, 24); spark((1.62, -.3, 1.36), .17); spark((.72, -.3, 1.34), .11); spark((1.72, -.3, .62), .1); shoot('star-wand', 1000, 1000, 3.4, (.2, 0, .1))
def moon(p=(0, 0, 0), R=1.5, tilt=0, parent=None): o = puffy(crescent(R), mat(MOON, .45, .2, .1, glow=.16), parent, .2, .2, 70, .04); o.location = p; o.rotation_euler = (math.pi/2, math.radians(tilt), 0); return o
def d_moon(): moon(tilt=24); shoot('moon', 900, 900, 4)
def cap(parent):
    m = mat((62, 92, 205), .8, 0, .1)
    pts = [(0, 0, .74, .38), (.02, 0, .9, .35), (.08, 0, 1.06, .3), (.18, 0, 1.2, .25), (.32, 0, 1.28, .2), (.47, -.02, 1.27, .16), (.61, -.04, 1.17, .125), (.7, -.06, 1.03, .1)]
    c = cloud(pts, (62, 92, 205), voxel=.025, soft=26, parent=parent); put(c, m); r = ring((0, 0, .68), .4, .1, mat(CREAM, .9, 0, .2), parent, (math.radians(-4), 0, 0)); ball((.74, -.08, .9), .15, mat(CREAM, .9, 0, .2), parent=parent)
def d_star_sleep():
    moon((0, .3, 0), 1.75, -72); r = star('sleep', (-.12, -.28, .12), 1.02, (0, -20, -4)); cap(r); spark((1.35, -.3, 1.25), .17); spark((1.72, -.3, .75), .1)
    shoot('star-sleep', 1200, 1100, 4.5, (0, 0, .1))
def d_cloud_a(): cloud([(-1.3, 0, -.15, .5), (-.65, .1, .2, .68), (.15, 0, .38, .8), (.95, .1, .1, .62), (1.5, 0, -.2, .42), (0, -.2, -.25, .6), (.6, -.25, -.28, .52), (-.75, -.2, -.28, .5)], voxel=.04, soft=12); shoot('cloud-a', 1100, 650, 4.4)
def d_cloud_b(): cloud([(-1.7, 0, -.1, .34), (-1.15, .1, .1, .48), (-.45, 0, .02, .46), (.2, 0, .22, .58), (.9, .1, .05, .5), (1.5, 0, -.12, .36), (0, -.2, -.2, .42), (-.8, -.15, -.2, .38), (.8, -.2, -.2, .4)], voxel=.04, soft=12); shoot('cloud-b', 1100, 520, 4.6)
def d_bank_front(): bank(3, (176, 194, 255)); shoot('bank-front', 2400, 620, 14, (0, 0, -1.35), .25, samples=64)
def d_bank_back(): bank(8, (116, 140, 232), 1.5); shoot('bank-back', 2400, 700, 14, (0, 0, -1.25), .25, .8, samples=64)
def text(ch, p, size, m, font, parent):
    c = bpy.data.curves.new('t', 'FONT'); c.body = ch; c.font = bpy.data.fonts.load(font); c.size = size; c.extrude = .05; c.bevel_depth = .02; c.bevel_resolution = 4; c.align_x = 'CENTER'; c.align_y = 'CENTER'
    o = bpy.data.objects.new('t', c); sc.collection.objects.link(o); o.location = p; o.rotation_euler = (math.pi/2, 0, 0); o.parent = parent; return put(o, m)
def d_c_language():
    F = 'C:/Windows/Fonts/segoeuib.ttf'
    def bubble(p, s, rgb, ch, ink, tail, rot):
        e = empty(p); e.scale = (s, s, s); e.rotation_euler = (0, math.radians(rot), math.radians(-8)); n = 40
        pts = [(1.05*math.copysign(abs(math.cos(t))**.7, math.cos(t)), .8*math.copysign(abs(math.sin(t))**.7, math.sin(t))) for t in [2*math.pi*i/n for i in range(n)]]; puffy(pts, mat(rgb, .35, .4, .05), e, .14, .1, 25, .04); puffy([(tail*.25, -.55), (tail*.75, -.55), (tail*.85, -1.12)], mat(rgb, .35, .4, .05), e, .12, .07, 6, .03); text(ch, (0, -.4, .02), 1.25, mat(ink, .3, .4), F, e)
    bubble((-.45, .3, .42), .86, BLUE, 'A', (255, 255, 255), -1, -6); bubble((.55, -.35, -.42), .8, MOON, '\u0639', INK, 1, 7); spark((1.2, -.3, .85), .2); shoot('c-language', 640, 640, 3.5)
def d_c_hold(): wand((0, 0, -.1), 1.25, 32); spark((-.5, -.2, 1), .26); spark((1.15, -.2, -.25), .17); spark((-.85, -.2, .2), .13, mat(BLUE, .3, .3, glow=.5)); shoot('c-hold', 640, 640, 3.3)
def d_c_badge():
    e = empty(); e.rotation_euler = (0, math.radians(-5), math.radians(14)); box((-.1, .1, .05), (2.1, .2, 1.65), mat(CREAM, .5, .2, .05), e, bevel=.09); box((-.1, .02, .05), (1.75, .12, 1.3), mat((74, 110, 225), .5, .2), e, bevel=.04); ball((.32, -.02, .38), .17, mat(MOON, .4, glow=.4), (1, .3, 1), e)
    cloud([(-.62, -.03, -.42, .24), (-.3, -.03, -.3, .3), (.06, -.03, -.42, .25), (.4, -.03, -.45, .2)], voxel=.03, soft=6, parent=e).scale = (1, .45, 1); star('wow', (.86, -.45, -.62), .52, (0, 10, -14)); shoot('c-badge', 640, 640, 3.2, (.05, 0, -.05))
def d_c_keys():
    e = empty(); e.rotation_euler = (math.radians(24), 0, math.radians(-20)); tube((0, 0, -.2), 1.2, .95, mat((62, 92, 205), .4, .4), e, (0, 0, math.pi/4), .9, .2).data.materials[0]; o = e.children[0]; o.modifiers.clear(); bpy.data.objects.remove(o)
    bpy.ops.mesh.primitive_cone_add(vertices=4, radius1=1.42, radius2=1.05, depth=.95, location=(0, 0, -.2), rotation=(0, 0, math.pi/4)); k = bpy.context.object; b = k.modifiers.new('b', 'BEVEL'); b.width = .2; b.segments = 10; smooth(k); put(k, mat(BLUE, .35, .5, .05)); k.parent = e
    t = puffy(STAR, mat(MOON, .3, .4, glow=.35), e, voxel=.04); t.rotation_euler = (0, 0, 0); t.scale = (.5, .5, .5); t.location = (0, 0, .3); spark((1.15, -.6, .95), .2); spark((-1.15, -.6, .75), .13); shoot('c-keys', 640, 640, 3.3, (0, 0, .05), .9)
def d_c_drop():
    m = mat((50, 70, 158), .35, .6); bpy.ops.mesh.primitive_uv_sphere_add(segments=96, ring_count=64, radius=.95, location=(0, 0, -.3)); o = bpy.context.object; bpy.ops.object.mode_set(mode='EDIT'); bpy.ops.mesh.select_all(action='SELECT'); bpy.ops.mesh.bisect(plane_co=(0, 0, .25), plane_no=(0, 0, 1), clear_outer=True); bpy.ops.object.mode_set(mode='OBJECT'); w = o.modifiers.new('w', 'SOLIDIFY'); w.thickness = .1; smooth(o); put(o, m)
    ring((0, 0, .26), .8, .11, m); tube((0, 0, .17), .74, .06, mat(MOON, .25, .3, glow=.9)); ball((-.28, -.1, .2), .17, mat(MOON, .25, glow=.8)); ball((.3, -.25, .2), .12, mat(MOON, .25, glow=.8))
    for a in (-35, -145, 90): ball((.62*math.cos(math.radians(a)), .62*math.sin(math.radians(a)), -1.1), .17, m)
    tiny((-.38, -.2, .85), .23, BLUE, .25, -14); tiny((.42, -.1, 1.05), .3, MOON, .4, 16); spark((.02, -.2, 1.35), .15); area((0, 0, 1), .5, 14, (0, 0, .2), (1, .75, .4)); shoot('c-drop', 640, 640, 3.3, (0, 0, .08), .7)
def d_c_results():
    random.seed(5); g = mat((205, 224, 255), .04, .2, glass=1)
    tube((0, 0, -.22), .82, 1.75, g, bevel=.26); tube((0, 0, .8), .68, .26, mat(BLUE, .4, .4), bevel=.07); ring((0, 0, .66), .69, .05, mat(CREAM, .6))
    for i, (x, y, z, s, c, r) in enumerate([(-.36, -.2, -.78, .27, MOON, 12), (.12, -.3, -.8, .25, BLUE, -20), (.44, -.05, -.66, .26, MOON, 30), (-.12, .1, -.52, .27, BLUSH, -8), (-.45, 0, -.33, .23, BLUE, 25), (.3, -.22, -.3, .27, MOON, -14), (-.08, -.25, -.12, .22, MOON, 40), (.42, .1, .08, .2, BLUE, 10), (-.3, 0, .16, .2, MOON, -30)]): tiny((x, y, z), s, c, .5, r)
    spark((1.12, -.3, .8), .19); spark((-1.08, -.3, .35), .14); shoot('c-results', 640, 640, 3.3, (0, 0, -.1))
def d_c_app():
    wall = mat(CREAM, .7, 0, .1); roof = mat((74, 110, 235), .55, .2); lamp = mat(MOON, .4, glow=1.6); wood = mat((58, 74, 150), .5)
    e = empty((0, 0, -.05)); e.rotation_euler = (0, 0, math.radians(-16)); tube((0, 0, -.38), .66, .95, wall, e, top=.6, bevel=.08); tube((0, 0, .52), 1.02, 1.15, roof, e, top=.06, bevel=.09); tube((.48, .1, .62), .12, .6, wall, e, bevel=.03)
    for s in ((-.24, -.6, -.25),): ring(s, .16, .035, wood, e, (math.pi/2, 0, 0)); ball(s, .15, lamp, (1, .3, 1), e)
    box((.22, -.6, -.52), (.3, .14, .56), wood, e, bevel=.09); ball((.3, -.7, -.5), .03, lamp, parent=e); tiny((0, -.05, 1.24), .2, MOON, .6, 0, e)
    cloud([(-.95, 0, -1, .34), (-.5, -.15, -1.05, .42), (0, -.1, -1.08, .46), (.5, -.15, -1.05, .42), (.95, 0, -1, .33)], voxel=.04, soft=10); shoot('c-app', 640, 640, 3.5, (0, 0, -.02))
# One charm for each tool's window.
def turned(x=0, y=0, z=0, p=(0, 0, 0)): e = empty(p); e.rotation_euler = [math.radians(v) for v in (x, y, z)]; return e
def d_t_edit():
    e = turned(0, 0, -12); ball((0, 0, 0), .72, mat(MOON, .35, .4, .1, glow=.2), parent=e); face('happy', -.74, e, 1.15)
    for i in range(10): a = math.radians(i*36); r = 1.08; ball((r*math.sin(a), 0, r*math.cos(a)), .13 if i % 2 else .18, mat(MOON if i % 2 else BLUE, .3, .4, glow=.2), parent=e)
    shoot('t-edit', 640, 640, 3.1)
def d_t_crop():
    e = turned(0, -5, 14); b, g = mat(BLUE, .3, .5), mat(MOON, .3, .4, glow=.2)
    box((-.72, 0, -.15), (.26, .3, 2.0), b, e, bevel=.1); box((.15, 0, -.85), (2.0, .3, .26), b, e, bevel=.1); box((.72, -.05, .15), (.26, .3, 2.0), g, e, bevel=.1); box((-.15, -.05, .85), (2.0, .3, .26), g, e, bevel=.1)
    star('wow', (0, -.1, 0), .5, (0, 5, -20)); shoot('t-crop', 640, 640, 3.3)
def d_t_resize():
    star('happy', (.42, .25, .2), .95, (0, 6, -14)); star('happy', (-.88, -.45, -.68), .42, (0, -10, -6), MOON); spark((-.75, -.3, .55), .18); spark((-.42, -.4, -.05), .1); shoot('t-resize', 640, 640, 3.4)
def d_t_gif():
    m = mat(MOON, .3, .3, glow=.4); arc(0, 0, 1.22, 1.22, 65, 285, .09, .1, m, None); star('happy', (.1, -.1, .05), .8, (0, 6, -12))
    star('happy', (.92, .1, -.8), .36, (0, -8, 20), MOON); spark((.62, -.3, 1.08), .24); spark((1.1, -.3, .35), .14); shoot('t-gif', 640, 640, 3.3)
def d_t_compress():
    e = star('wow', (0, 0, 0), 1, (0, 0, -10)); e.scale = (1.12, 1, .62); c = mat(CREAM, .5, .3); b = mat((74, 110, 235), .4, .4)
    for k in (-1, 1): box((0, 0, k*.82), (2.2, 1, .24), c, bevel=.1); ball((0, 0, k*1.08), .24, b); 
    shoot('t-compress', 640, 640, 3.4)
def d_t_convert():
    e = turned(14, -10, 0); h = mat((44, 62, 150), .5, .4); tube((0, 0, -.35), .74, 1.15, h, e, top=.86, bevel=.06); ring((0, 0, .24), 1.02, .13, h, e).scale = (1, 1, .6); ring((0, 0, -.02), .82, .08, mat(MOON, .4, .3, glow=.2), e).scale = (1, 1, 1.6); tube((0, 0, .235), .86, .04, mat(INK, .9, 0), e)
    star('happy', (.02, -.1, .78), .55, (0, 8, -12)); spark((.95, -.3, .95), .2); spark((-.9, -.3, .8), .14); spark((-.5, -.3, 1.3), .1); shoot('t-convert', 640, 640, 3.4, (0, 0, .1))
def d_t_metadata():
    e = turned(0, 28, -16); m = mat(BLUE, .32, .5, .05); puffy([(-.7, -1.1), (.7, -1.1), (.7, .45), (.25, 1.0), (-.25, 1.0), (-.7, .45)], m, e, .1, .08, 18, .035); ring((0, -.22, .62), .17, .06, mat(MOON, .3, .4, glow=.2), e, (math.pi/2, 0, 0)); ball((0, -.17, .62), .13, mat(INK, .8, 0), (1, .3, 1), e)
    c = mat(CREAM, .5, .2); [box((x, -.22, z), (w, .1, .13), c, e, bevel=.05) for x, z, w in ((0, .02, .85), (-.12, -.3, .6), (0, -.62, .85))]
    spark((1.05, -.3, .7), .19); spark((-1.0, -.3, -.55), .13); shoot('t-metadata', 640, 640, 3.2)
def d_t_redact():
    r = star('happy', (0, 0, 0), 1.12, (0, 4, -12)); m = mat(INK, .4, .4); y = -.42
    for x in (-.24, .24): ball((x, y, .11), .24, m, (1.1, .42, .74), r)
    ball((0, y, .12), .15, m, (1.2, .5, .6), r); g = mat(MOON, .3, .3, glow=.3)
    for x in (-.24, .24): tiny((x, y-.12, .11), .1, MOON, .4, 0, r)
    shoot('t-redact', 640, 640, 3)
def d_t_annotate():
    e = turned(0, 38, -10); tube((0, 0, .15), .3, 1.5, mat(BLUE, .3, .5), e, bevel=.05); tube((0, 0, -.82), .02, .46, mat(CREAM, .5, .2), e, top=.3, bevel=.01); tube((0, 0, -1.0), .012, .13, mat(INK, .4), e, top=.09, bevel=.004); tube((0, 0, .98), .31, .2, mat(MOON, .3, .4, glow=.15), e, bevel=.04); ball((0, 0, 1.12), .28, mat(BLUSH, .5, .2), (1, 1, .85), e)
    arc(-.15, -1.05, .62, .16, 185, 350, .055, -.2, mat(MOON, .3, .3, glow=.4), None); spark((-1.0, -.3, .15), .2); spark((1.0, -.3, -.35), .13); shoot('t-annotate', 640, 640, 3.3)
def d_t_addbg():
    e = turned(0, -6, 14); box((0, .1, 0), (2.35, .22, 1.95), mat(CREAM, .5, .2, .05), e, bevel=.1); box((0, .02, 0), (1.95, .14, 1.55), mat((86, 122, 235), .5, .2), e, bevel=.04)
    moon((.52, -.12, .36), 1.5, 24, e).scale = (.2, .2, .2); cloud([(-.7, -.03, -.45, .28), (-.3, -.03, -.3, .36), (.14, -.03, -.42, .3), (.58, -.03, -.5, .24)], voxel=.03, soft=6, parent=e).scale = (1, .45, 1); tiny((-.45, -.12, .42), .12, MOON, .5, 10, e); star('happy', (-.3, -.42, -.1), .45, (0, -6, -8), parent=e); shoot('t-addbg', 640, 640, 3.3)
def d_t_trim():
    b = mat(BLUE, .3, .5); m = mat((226, 233, 255), .2, .5)
    for k in (-1, 1):
        e = turned(0, k*24, 0, (0, -.08*k, .05)); o = puffy([(-.13, -.1), (.13, -.1), (.1, .9), (0, 1.25), (-.1, .9)], m, e, .05, .03, 8, .025); o.location = (0, 0, .05); r = ring((k*-.12, 0, -.68), .34, .115, b, e, (math.pi/2, 0, 0)); r.scale = (1, 1.15, 1); box((0, 0, -.2), (.2, .16, .5), b, e, bevel=.06)
    ball((0, -.2, .05), .12, mat(MOON, .3, .4, glow=.3)); spark((.95, -.3, .5), .18); spark((-.95, -.3, .35), .13); shoot('t-trim', 640, 640, 3.2, (0, 0, .05))
def d_t_extract():
    e = turned(6, -5, 16); box((0, 0, -.1), (2.1, .8, 1.35), mat(BLUE, .35, .5, .05), e, bevel=.24); box((-.35, 0, .62), (.7, .6, .3), mat(CREAM, .5, .3), e, bevel=.1); tube((.05, -.45, -.12), .52, .3, mat(CREAM, .4, .4), e, (math.pi/2, 0, 0), bevel=.06); ball((.05, -.55, -.12), .4, mat(INK, .1, .8), (1, .4, 1), e); ball((.17, -.72, .02), .08, mat((255, 255, 255), .2, glow=.6), (1, .5, 1), e); ball((.72, -.4, .28), .1, mat(MOON, .3, glow=1), (1, .5, 1), e)
    spark((1.2, -.3, .95), .22); spark((.75, -.3, 1.2), .11); shoot('t-extract', 640, 640, 3.4, (0, 0, .1))
def d_t_speed():
    e = turned(0, 38, -8, (.12, 0, .12)); c, b, g = mat(CREAM, .35, .5), mat(BLUE, .3, .5), mat(MOON, .3, .3, glow=.7)
    ball((0, 0, .1), .52, c, (1, 1, 1.75), e); ball((0, 0, .7), .37, b, (1, 1, 1.05), e); ring((0, -.47, .25), .2, .06, b, e, (math.pi/2, 0, 0)); ball((0, -.46, .25), .19, mat(INK, .1, .8), (1, .4, 1), e)
    for a in (0, 120, 240): t = math.radians(a+90); ball((.5*math.cos(t), .5*math.sin(t), -.55), .24, b, (.8, .8, 1.5), e)
    ball((0, 0, -.98), .24, g, (1, 1, 1.5), e); cloud([(-.95, 0, -.95, .3), (-.62, -.1, -1.1, .32), (-.25, -.1, -1.2, .24), (-1.2, 0, -1.15, .2)], voxel=.035, soft=8); spark((-.85, -.3, .55), .18); spark((1.1, -.3, -.45), .13); shoot('t-speed', 640, 640, 3.6)
todo = {k[2:].replace('_', '-'): v for k, v in list(globals().items()) if k.startswith('d_')}
for n, f in todo.items():
    if not only or n in only: reset(); f(); print('drew', n, flush=True)

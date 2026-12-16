"""
Builds Timoney's avatar from code: a porcelain salesman bust with screen eyes,
floating brows, a talking mouth and an amber tie (the one feature that stays
the same whatever form he takes). Exports assets/timoney.glb with ARKit-named
morph targets, so the live door's ModelRig drives it like any face rig.

Run:  python scripts/avatar/build_timoney.py   (needs the `bpy` package, Blender 5.x)

Everything is procedural and original: no scans, no downloaded meshes, nobody's
likeness. He is deliberately not human (ADR-011, plan: never a realistic person).
Units are metres. Blender is Z-up and the face looks down -Y; glTF export turns
that into Y-up facing +Z.
"""
import math
import sys
from pathlib import Path

import bpy  # first: it makes bmesh and mathutils importable
import bmesh
from mathutils import Matrix, Vector
from mathutils.bvhtree import BVHTree

ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / "assets" / "timoney.glb"

bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene


def smooth(e0, e1, x):
    t = max(0.0, min(1.0, (x - e0) / (e1 - e0)))
    return t * t * (3 - 2 * t)


def lin(c):
    return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4


def hexcolor(h):
    return tuple(lin(int(h[i:i + 2], 16) / 255) for i in (1, 3, 5))


def material(name, color, rough=0.4, metal=0.0, coat=0.0, emit=None, strength=0.0):
    color = hexcolor(color) if isinstance(color, str) else color
    emit = hexcolor(emit) if isinstance(emit, str) else emit
    m = bpy.data.materials.new(name)
    p = m.node_tree.nodes["Principled BSDF"]
    p.inputs["Base Color"].default_value = (*color, 1)
    p.inputs["Roughness"].default_value = rough
    p.inputs["Metallic"].default_value = metal
    p.inputs["Coat Weight"].default_value = coat
    p.inputs["Coat Roughness"].default_value = 0.08
    if emit:
        p.inputs["Emission Color"].default_value = (*emit, 1)
        p.inputs["Emission Strength"].default_value = strength
    return m


PORCELAIN = material("Porcelain", "#e9dfd2", rough=0.28, coat=0.8)
PORCELAIN_SHADE = material("Porcelain shade", "#b9ab9c", rough=0.38, coat=0.4)
LENS = material("Eye lens", "#060607", rough=0.04, coat=1.0)
IRIS = material("Iris glow", "#ff9a3c", rough=0.3, emit="#ff8a2a", strength=1.1)
PUPIL = material("Pupil", "#000000", rough=0.2)
GLINT = material("Eye glint", "#ffffff", rough=0.1, emit="#fff6e8", strength=2.5)
BROW = material("Brow", "#231c17", rough=0.55)
HAIR = material("Hair", "#2a201b", rough=0.22, coat=1.0)
MOUTH = material("Mouth", "#2a0e0e", rough=0.7)
TEETH = material("Teeth", "#f2ece2", rough=0.3, coat=0.5)
TONGUE = material("Tongue", "#a8443a", rough=0.5)
JACKET = material("Jacket", "#1b2233", rough=0.62, coat=0.15)
SHIRT = material("Shirt", "#f1ede6", rough=0.6)
TIE = material("Tie", "#e8781e", rough=0.32, coat=0.5, emit="#ff7a18", strength=0.05)
SPEAKER = material("Speaker ring", "#ff9a3c", rough=0.3, emit="#ff8a2a", strength=0.9)
METAL = material("Gunmetal", "#3a3a40", rough=0.3, metal=1.0)


def mesh_object(name, bm, mat, parent=None, shade_smooth=True):
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    if shade_smooth:
        for poly in me.polygons:
            poly.use_smooth = True
    me.materials.append(mat)
    ob = bpy.data.objects.new(name, me)
    scene.collection.objects.link(ob)
    if parent:
        ob.parent = parent
    return ob


def empty(name, location, parent=None):
    ob = bpy.data.objects.new(name, None)
    ob.location = location
    scene.collection.objects.link(ob)
    if parent:
        ob.parent = parent
    return ob


def add_keys(ob, keys):
    """keys: {name: fn(co: Vector) -> Vector offset}, in the object's local space."""
    ob.shape_key_add(name="Basis", from_mix=False)
    base = [v.co.copy() for v in ob.data.vertices]
    for name, fn in keys.items():
        key = ob.shape_key_add(name=name, from_mix=False)
        for i, co in enumerate(base):
            key.data[i].co = co + fn(co)


# ── Head ─────────────────────────────────────────────────────────────────
# A soft egg: wide cranium, tapered jaw, the faintest nose and brow ridge.
HEAD_PIVOT = Vector((0, 0, 1.425))  # the neck joint: head turns about this point
HEAD_CENTER = Vector((0, 0, 0.142))  # head centre, relative to the pivot

head_root = empty("Head", HEAD_PIVOT)

def head_shape(u):
    x, y, z = u.x, u.y, u.z
    taper = 1 - 0.20 * smooth(0.0, 1.0, -z) ** 1.2
    x *= taper * (1 + 0.05 * smooth(0.2, 0.9, z))
    y *= 1 - 0.18 * smooth(0.1, 1.0, -z)
    front = smooth(0.2, 0.9, -y)
    nose = 0.055 * math.exp(-((x / 0.13) ** 2 + ((z + 0.02) / 0.16) ** 2)) * front
    ridge = 0.03 * math.exp(-((z - 0.28) / 0.08) ** 2) * front * smooth(0.5, 0.05, abs(x))
    cheek = 0.03 * math.exp(-(((abs(x) - 0.42) / 0.16) ** 2 + ((z + 0.12) / 0.16) ** 2)) * front
    y -= nose + ridge + cheek
    return Vector((x * 0.112, y * 0.118, z * 0.138))

bm = bmesh.new()
bmesh.ops.create_uvsphere(bm, u_segments=96, v_segments=72, radius=1.0)
for v in bm.verts:
    v.co = head_shape(v.co.normalized()) + HEAD_CENTER
head = mesh_object("Head shell", bm, PORCELAIN, head_root)

# A tree for placing features exactly on the face.
head_bm = bmesh.new()
head_bm.from_mesh(head.data)
tree = BVHTree.FromBMesh(head_bm)

def surface(x, z, inset=0.0):
    """The point on the face at (x, z), relative to the head pivot, and the surface normal there."""
    hit, normal, _, _ = tree.ray_cast(Vector((x, -1.0, z)), Vector((0, 1, 0)))
    if hit is None:
        raise RuntimeError(f"No face at x={x} z={z}")
    return hit + normal * -inset, normal

MOUTH_Z = HEAD_CENTER.z - 0.058
EYE_Z = HEAD_CENTER.z + 0.012
EYE_X = 0.043

# Jaw: the lower face swings about a hinge behind the mouth, so the chin moves
# down and back and never covers the mouth opening.
JAW_HINGE = Vector((0, 0.03, MOUTH_Z + 0.004))
def jaw_open(co):
    rel = co - HEAD_CENTER
    below = smooth(MOUTH_Z - HEAD_CENTER.z + 0.002, MOUTH_Z - HEAD_CENTER.z - 0.035, rel.z)
    front = smooth(0.02, -0.05, rel.y)
    w = below * front
    rot = Matrix.Rotation(math.radians(-11 * w), 3, "X")
    return (JAW_HINGE + rot @ (co - JAW_HINGE)) - co

def cheek(side):
    def fn(co):
        rel = co - HEAD_CENTER
        w = math.exp(-(((rel.x - side * 0.052) / 0.026) ** 2 + ((rel.z + 0.03) / 0.024) ** 2)) * smooth(0, -0.07, rel.y)
        return Vector((0, -0.004 * w, 0.005 * w))
    return fn

add_keys(head, {"jawOpen": jaw_open, "cheekSquintLeft": cheek(1), "cheekSquintRight": cheek(-1), "cheekPuff": lambda co: Vector((0, 0, 0))})

# Molded hair: a glossy shell over the crown with a swept front and a side part,
# like a vinyl toy's. It turns a blank egg into a character, and a salesman.
def hair_radius(u):
    front = smooth(0.0, 0.9, -u.y)
    quiff = 0.19 * math.exp(-(((u.x + 0.10) / 0.50) ** 2 + ((u.z - 0.66) / 0.24) ** 2)) * front
    part = -0.018 * math.exp(-((u.x - 0.34) / 0.045) ** 2) * smooth(0.3, 0.8, u.z) * smooth(-0.6, 0.2, -u.y)
    sweep = 0.02 * smooth(0.4, 1.0, u.z) * smooth(-0.2, 0.6, u.x)  # fuller on the swept side
    return 1.035 + quiff + part + sweep

def hair_cut(u):
    return 0.18 - 0.30 * u.y + 0.14 * u.x * u.x

def hair_dir(phi, t):
    """Direction on the unit sphere: azimuth phi, t from the hairline (0) to the crown (1)."""
    z = 0.0
    for _ in range(12):  # the hairline height depends on where it is, so settle it
        r = math.sqrt(max(0.0, 1 - z * z))
        z = hair_cut(Vector((r * math.cos(phi), r * math.sin(phi), z)))
    z = z + (1 - z) * t ** 0.85
    r = math.sqrt(max(0.0, 1 - z * z))
    return Vector((r * math.cos(phi), r * math.sin(phi), z))

# Built as a grid from the hairline up, so the hairline is a smooth curve, not stair steps.
bm = bmesh.new()
NPHI, NT = 128, 36
rows = []
for j in range(NT):
    t = j / NT
    row = []
    for i in range(NPHI):
        u = hair_dir(2 * math.pi * i / NPHI, t)
        row.append(bm.verts.new(head_shape(u) * hair_radius(u) + HEAD_CENTER))
    rows.append(row)
crown = bm.verts.new(head_shape(Vector((0, 0, 1))) * hair_radius(Vector((0, 0, 1))) + HEAD_CENTER)
for j in range(NT - 1):
    for i in range(NPHI):
        bm.faces.new((rows[j][i], rows[j][(i + 1) % NPHI], rows[j + 1][(i + 1) % NPHI], rows[j + 1][i]))
for i in range(NPHI):
    bm.faces.new((rows[-1][i], rows[-1][(i + 1) % NPHI], crown))
# Tuck the open edge back onto the scalp so the hairline has thickness, not a gap.
lip = [bm.verts.new(HEAD_CENTER + (v.co - HEAD_CENTER) * 0.955) for v in rows[0]]
for i in range(NPHI):
    bm.faces.new((lip[i], lip[(i + 1) % NPHI], rows[0][(i + 1) % NPHI], rows[0][i]))
bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
mesh_object("Hair", bm, HAIR, head_root)
head_root.scale = (1.12, 1.12, 1.12)  # a touch of toy proportion: big head, small body

# Speaker pucks where ears would be: he is a voice, after all.
for side, name in ((1, "Left"), (-1, "Right")):
    bm = bmesh.new()
    bmesh.ops.create_cone(bm, cap_ends=True, segments=48, radius1=0.026, radius2=0.021, depth=0.014)
    bmesh.ops.rotate(bm, verts=bm.verts, cent=(0, 0, 0), matrix=Matrix.Rotation(math.radians(90), 3, "Y"))
    bmesh.ops.translate(bm, verts=bm.verts, vec=Vector((side * 0.112, 0.004, HEAD_CENTER.z - 0.006)))
    mesh_object(f"Ear puck {name}", bm, PORCELAIN_SHADE, head_root)
    bm = bmesh.new()
    bmesh.ops.create_circle(bm, cap_ends=False, segments=48, radius=0.016)
    ring = bmesh.ops.extrude_edge_only(bm, edges=bm.edges[:])
    for v in [e for e in ring["geom"] if isinstance(e, bmesh.types.BMVert)]:
        v.co *= 1.18
    bmesh.ops.rotate(bm, verts=bm.verts, cent=(0, 0, 0), matrix=Matrix.Rotation(math.radians(90), 3, "Y"))
    bmesh.ops.translate(bm, verts=bm.verts, vec=Vector((side * 0.1195, 0.004, HEAD_CENTER.z - 0.006)))
    mesh_object(f"Ear ring {name}", bm, SPEAKER, head_root)

# ── Eyes ─────────────────────────────────────────────────────────────────
# Glossy black lenses with a glowing amber iris. Each eye is a node that turns
# for gaze; the lens squashes shut to blink.
LENS_R = 0.0235
FLAT = 0.62  # lenses and lids are flattened front to back

def disc(radius, segments=48):
    bm = bmesh.new()
    bmesh.ops.create_circle(bm, cap_ends=True, segments=segments, radius=radius)
    bmesh.ops.rotate(bm, verts=bm.verts, cent=(0, 0, 0), matrix=Matrix.Rotation(math.radians(90), 3, "X"))
    return bm

for side, name in ((1, "Left"), (-1, "Right")):
    # Character's left is +X (viewer's right).
    hit, _ = surface(side * EYE_X, EYE_Z)
    centre = hit + Vector((0, LENS_R * FLAT * 0.55, 0))
    eye = empty(f"{name}Eye", centre, head_root)

    bm = bmesh.new()
    bmesh.ops.create_uvsphere(bm, u_segments=48, v_segments=32, radius=LENS_R)
    bmesh.ops.scale(bm, vec=Vector((1, FLAT, 1)), verts=bm.verts)
    lens = mesh_object(f"{name} lens", bm, LENS, eye)
    front = -LENS_R * FLAT
    iris = disc(0.0118)
    bmesh.ops.translate(iris, verts=iris.verts, vec=Vector((0, front - 0.0004, 0)))
    iris = mesh_object(f"{name} iris", iris, IRIS, eye, shade_smooth=False)
    pupil = disc(0.0052)
    bmesh.ops.translate(pupil, verts=pupil.verts, vec=Vector((0, front - 0.0007, 0)))
    pupil = mesh_object(f"{name} pupil", pupil, PUPIL, eye, shade_smooth=False)
    glint = disc(0.0021, 16)
    bmesh.ops.translate(glint, verts=glint.verts, vec=Vector((0.0047, front - 0.0009, 0.0050)))
    glint = mesh_object(f"{name} glint", glint, GLINT, eye, shade_smooth=False)

    # No lids: the lens itself closes. A squash is a straight line between two
    # shapes, so it blends cleanly at every weight, where a rolling lid would
    # cut through the eye halfway. Closed, each eye is a soft downward arc.
    def closed_z(x):
        return -0.10 * LENS_R - 0.32 * x * x / LENS_R

    def squint(co):
        z0 = 0.5 * LENS_R
        return Vector((0, 0, (z0 + (co.z - z0) * 0.58) - co.z))

    def wide(co):
        return Vector((co.x * 0.09, 0, co.z * 0.12))

    add_keys(lens, {
        f"eyeBlink{name}": lambda co: Vector((0, 0, closed_z(co.x) + co.z * 0.07 - co.z)),
        f"eyeSquint{name}": squint,
        f"eyeWide{name}": wide,
    })
    for part in (iris, pupil, glint):
        add_keys(part, {
            # The glow sinks behind the closing lens instead of squashing to a line.
            f"eyeBlink{name}": lambda co: Vector((co.x * -0.4, 0.004, closed_z(co.x) - co.z)),
            f"eyeSquint{name}": squint,
            f"eyeWide{name}": wide,
        })

    # ── Brow: a soft floating capsule over each eye ────────────────────────
    bm = bmesh.new()
    seg, rings = 40, 12
    length, thick = 0.036, 0.0046
    verts = []
    for i in range(seg + 1):
        t = i / seg  # 0 inner end, 1 outer end
        taper = math.sin(math.pi * (0.08 + 0.84 * t)) ** 0.5 * (1.0 - 0.25 * t)
        bx = side * (EYE_X - length * 0.45 + length * t)
        bz = EYE_Z + 0.034 + 0.004 * math.sin(math.pi * t) - 0.002 * t
        p, n = surface(bx, bz)
        ring = []
        for j in range(rings):
            a = 2 * math.pi * j / rings
            off = Vector((0, -math.cos(a) * thick * 0.55 * taper - 0.0026, math.sin(a) * thick * taper))
            ring.append(bm.verts.new(p + off))
        verts.append(ring)
    for i in range(seg):
        for j in range(rings):
            a, b = verts[i][j], verts[i][(j + 1) % rings]
            c, d = verts[i + 1][(j + 1) % rings], verts[i + 1][j]
            bm.faces.new((a, b, c, d))
    bmesh.ops.contextual_create(bm, geom=verts[0])
    bmesh.ops.contextual_create(bm, geom=verts[-1])
    brow = mesh_object(f"Brow {name}", bm, BROW, head_root)
    inner_x = side * (EYE_X - length * 0.45)

    def along(co, inner_x=inner_x):
        return max(0.0, min(1.0, (co.x - inner_x) / (side * length)))

    add_keys(brow, {
        "browInnerUp": lambda co: Vector((0, 0, 0.0065 * (1 - along(co)) ** 1.4)),
        f"browDown{name}": lambda co: Vector((0, -0.0008, -0.004 - 0.003 * (1 - along(co)))),
        f"browOuterUp{name}": lambda co: Vector((0, 0, 0.0065 * along(co) ** 1.4)),
    })

# ── Mouth ────────────────────────────────────────────────────────────────
# A dark opening on the face that every mouth shape reshapes: a thin smiling
# line at rest. Teeth and tongue are strips that grow as the mouth opens.
MOUTH_W = 0.031
U, V = 40, 14

def mouth_pos(u, v, top, bottom, width=1.0, corner_lift=(0.0, 0.0), centre_drop=0.0, forward=0.0):
    """u in [-1,1] across, v in [0,1] from upper to lower edge. Returns a point on the face."""
    w = MOUTH_W * width
    x = u * w
    curve = 0.0028 * u * u  # resting smile: corners a little higher
    lift = corner_lift[0] if u > 0 else corner_lift[1]
    shape = (1 - u * u) ** 0.5
    upper = top * shape
    lower = bottom * shape
    z = MOUTH_Z + curve + lift * u * u + upper - (upper + lower) * v - centre_drop * (1 - u * u)
    p, n = surface(x, z)
    return p + Vector((0, -0.0012 - forward * (1 - u * u), 0))

# Each mouth pose as parameters of the same patch. Neutral is a hairline.
NEUTRAL = dict(top=0.0007, bottom=0.0007)
POSES = {
    "jawOpen": dict(top=0.003, bottom=0.022),
    "mouthClose": dict(top=0.0001, bottom=0.0001),
    "mouthFunnel": dict(top=0.006, bottom=0.008, width=0.55, forward=0.003),
    "mouthPucker": dict(top=0.002, bottom=0.003, width=0.4, forward=0.005),
    "mouthSmileLeft": dict(top=0.0012, bottom=0.002, corner_lift=(0.007, 0.0)),
    "mouthSmileRight": dict(top=0.0012, bottom=0.002, corner_lift=(0.0, 0.007)),
    "mouthStretchLeft": dict(top=0.0016, bottom=0.003, width=1.12),
    "mouthStretchRight": dict(top=0.0016, bottom=0.003, width=1.12),
    "mouthPressLeft": dict(top=0.0002, bottom=0.0002, width=1.05),
    "mouthPressRight": dict(top=0.0002, bottom=0.0002, width=1.05),
    "mouthRollLower": dict(top=0.0005, bottom=0.0001, centre_drop=-0.001),
    "mouthUpperUpLeft": dict(top=0.004, bottom=0.0008),
    "mouthUpperUpRight": dict(top=0.004, bottom=0.0008),
    "mouthShrugUpper": dict(top=0.0004, bottom=0.0004, centre_drop=-0.0015),
    "mouthFrownLeft": dict(top=0.0008, bottom=0.0008, corner_lift=(-0.004, 0.0)),
    "mouthFrownRight": dict(top=0.0008, bottom=0.0008, corner_lift=(0.0, -0.004)),
}
# Single-sided poses are written as full-mouth parameters; keep only their side.
SIDED = {k: (1 if k.endswith("Left") else -1) for k in POSES if k.endswith(("Left", "Right"))}

def patch(params):
    p = dict(NEUTRAL)
    p.update(params)
    return [[mouth_pos(-1 + 2 * i / U, j / V, **p) for i in range(U + 1)] for j in range(V + 1)]

def make_patch(name, mat, rows):
    bm = bmesh.new()
    grid = [[bm.verts.new(p) for p in row] for row in rows]
    for j in range(len(rows) - 1):
        for i in range(len(rows[0]) - 1):
            bm.faces.new((grid[j][i], grid[j][i + 1], grid[j + 1][i + 1], grid[j + 1][i]))
    return mesh_object(name, bm, mat, head_root)

def keyed_patch(name, mat, builder):
    base = builder(patch({}))
    ob = make_patch(name, mat, base)
    ob.shape_key_add(name="Basis", from_mix=False)
    flat_base = [p for row in base for p in row]
    for key, params in POSES.items():
        rows = builder(patch(params))
        flat = [p for row in rows for p in row]
        k = ob.shape_key_add(name=key, from_mix=False)
        for i, co in enumerate(flat):
            if key in SIDED:
                # Blend toward the pose only on its side of the mouth.
                s = SIDED[key]
                wgt = smooth(-0.15, 0.6, s * (flat_base[i].x / MOUTH_W))
                co = flat_base[i].lerp(co, wgt)
            k.data[i].co = co
    return ob

keyed_patch("Mouth", MOUTH, lambda rows: rows)

def strip(rows, from_top, depth_rows):
    """Teeth hang from the upper edge, the tongue rises from the lower one, both inside the opening."""
    out = []
    n = len(rows) - 1
    for j in range(depth_rows + 1):
        t = j / depth_rows
        row = []
        for i in range(len(rows[0])):
            top, bottom = rows[0][i], rows[n][i]
            frac = 0.32 * t if from_top else 1 - 0.38 * t
            u = abs(-1 + 2 * i / U)
            inset = 1 - smooth(0.55, 1.0, u)  # keep clear of the corners
            p = top.lerp(bottom, frac * inset + (0 if from_top else (1 - inset)))
            row.append(p + Vector((0, -0.00025, 0)))
        out.append(row)
    return out

keyed_patch("Teeth", TEETH, lambda rows: strip(rows, True, 3))
keyed_patch("Tongue", TONGUE, lambda rows: strip(rows, False, 3))

# ── Neck, shoulders, suit and tie ────────────────────────────────────────
bm = bmesh.new()
bmesh.ops.create_cone(bm, cap_ends=False, segments=48, radius1=0.040, radius2=0.035, depth=0.07)
bmesh.ops.translate(bm, verts=bm.verts, vec=Vector((0, 0.008, 1.405)))
mesh_object("Neck", bm, PORCELAIN_SHADE)
bm = bmesh.new()
bmesh.ops.create_cone(bm, cap_ends=False, segments=48, radius1=0.043, radius2=0.043, depth=0.006)
bmesh.ops.translate(bm, verts=bm.verts, vec=Vector((0, 0.008, 1.424)))
mesh_object("Neck joint", bm, METAL)

def torso_shape(u):
    x, y, z = u.x, u.y, u.z
    z = min(z, 0.85)
    shoulder = 1 + 0.25 * smooth(0.0, 0.6, z) * (1 - smooth(0.6, 0.85, z))
    return Vector((x * 0.19 * shoulder, y * 0.105, z * 0.16))

bm = bmesh.new()
bmesh.ops.create_uvsphere(bm, u_segments=72, v_segments=48, radius=1.0)
bmesh.ops.delete(bm, geom=[v for v in bm.verts if v.co.z < -0.55], context="VERTS")
for v in bm.verts:
    v.co = torso_shape(v.co) + Vector((0, 0.01, 1.255))
torso = mesh_object("Jacket", bm, JACKET)
torso_bm = bmesh.new()
torso_bm.from_mesh(torso.data)
torso_tree = BVHTree.FromBMesh(torso_bm)

def chest(x, z, out=0.0):
    hit, normal, _, _ = torso_tree.ray_cast(Vector((x, -1.0, min(z, 1.386))), Vector((0, 1, 0)))
    if hit is None:
        raise RuntimeError(f"No chest at x={x} z={z}")
    if z > 1.386:  # above the shoulder line: rise up along the neck instead
        hit = hit + Vector((0, 0.35 * (z - 1.386), z - 1.386))
    return hit + normal * out

def ribbon(name, mat, outline, out=0.001, rows=10):
    """A thin piece laid on the chest: outline is a list of (x, z) across rows."""
    bm = bmesh.new()
    grid = []
    for (xl, zl), (xr, zr) in outline:
        row = []
        for i in range(rows + 1):
            t = i / rows
            row.append(bm.verts.new(chest(xl + (xr - xl) * t, zl + (zr - zl) * t, out)))
        grid.append(row)
    for j in range(len(grid) - 1):
        for i in range(rows):
            bm.faces.new((grid[j][i], grid[j][i + 1], grid[j + 1][i + 1], grid[j + 1][i]))
    ob = mesh_object(name, bm, mat)
    mod = ob.modifiers.new("thick", "SOLIDIFY")
    mod.thickness = 0.0025
    return ob

TOP = 1.378
# The shirt shows in a V between the lapels.
ribbon("Shirt", SHIRT, [((-0.045 * (1 - t), TOP - 0.17 * t), (0.045 * (1 - t), TOP - 0.17 * t)) for t in [i / 12 for i in range(13)]], out=0.0008)
# Lapels: wide at the shoulder, meeting low.
for side, name in ((1, "Left"), (-1, "Right")):
    pts = []
    for i in range(13):
        t = i / 12
        inner = side * 0.045 * (1 - t)
        outer = side * (0.105 - 0.07 * t)
        pts.append(((inner, TOP - 0.17 * t), (outer, TOP - 0.02 - 0.16 * t)))
    ribbon(f"Lapel {name}", JACKET, pts, out=0.0035)
# Collar points.
for side, name in ((1, "Left"), (-1, "Right")):
    ribbon(f"Collar {name}", SHIRT, [((side * 0.012, TOP + 0.012 - 0.04 * t), (side * (0.042 - 0.012 * t), TOP + 0.01 - 0.045 * t)) for t in [i / 6 for i in range(7)]], out=0.004)
# The tie: knot, then a blade that widens to a point.
ribbon("Tie knot", TIE, [((-0.0105 + 0.003 * t, TOP + 0.002 - 0.022 * t), (0.0105 - 0.003 * t, TOP + 0.002 - 0.022 * t)) for t in [i / 6 for i in range(7)]], out=0.006)
blade = []
for i in range(21):
    t = i / 20
    half = 0.008 + 0.012 * t if t < 0.92 else 0.02 * (1 - (t - 0.92) / 0.08) + 0.0005
    blade.append(((-half, TOP - 0.022 - 0.15 * t), (half, TOP - 0.022 - 0.15 * t)))
ribbon("Tie", TIE, blade, out=0.0045)

# ── Export ───────────────────────────────────────────────────────────────
for ob in scene.objects:
    if ob.type == "MESH":
        ob.select_set(True)
OUT.parent.mkdir(parents=True, exist_ok=True)
bpy.ops.export_scene.gltf(
    filepath=str(OUT),
    export_format="GLB",
    export_apply=True,
    export_morph=True,
    export_morph_normal=True,
    export_yup=True,
    export_extras=True,
)
print("wrote", OUT, OUT.stat().st_size // 1024, "KB")

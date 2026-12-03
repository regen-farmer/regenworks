"""Low-poly 3D models of the screening species, for the map's 3D view.

Run with Blender's Python (the `bpy` module, Blender 4.2+):

    python3 packages/frontend/scripts/blender/species_models.py

It writes one .glb per species to packages/frontend/public/3dmodels/species/
and `index.json` (slug -> height, width, Latin and common names) that the map uses to pick
a model. Models are built procedurally from the table below, in metres at a
productive age (not the species' maximum height), Z up, base at the origin.
Each is a few hundred triangles so thousands of trees stay fast on the map.

To add or change a species, edit SPECIES and run the script again.
"""

import json
import math
import random
import sys
from pathlib import Path

import bpy  # first: it makes bmesh and mathutils importable
import bmesh  # noqa: E402
from mathutils import Vector  # noqa: E402

OUT = Path(__file__).resolve().parents[2] / "public" / "3dmodels" / "species"

BARK = (0.33, 0.24, 0.17)
BARK_GREY = (0.45, 0.43, 0.40)
BARK_DARK = (0.22, 0.17, 0.13)
GREEN = (0.20, 0.42, 0.14)
GREEN_DARK = (0.13, 0.30, 0.10)
GREEN_LIGHT = (0.36, 0.55, 0.20)
GREEN_BLUE = (0.22, 0.40, 0.26)
SILVER = (0.55, 0.62, 0.52)

# kind: tree (trunk + round crown), columnar, conifer, shrub (multi-stem), coppice (many rods)
# h, w: height and crown width in m; trunk: clear trunk as a share of the height
# crown: crown height / width; blobs: leaf clusters; fruit: (colour, count) or None
SPECIES = [
    dict(slug="walnut", common=["walnut", "valnød"], latin=["Juglans regia"], kind="tree", h=12, w=10, trunk=0.32, crown=0.75, blobs=9, bark=BARK_GREY, leaf=[GREEN, GREEN_LIGHT], fruit=None),
    dict(slug="heartnut", common=["heartnut"], latin=["Juglans ailantifolia"], kind="tree", h=9, w=8, trunk=0.3, crown=0.8, blobs=8, bark=BARK_GREY, leaf=[GREEN_LIGHT, GREEN], fruit=None),
    dict(slug="sweet-chestnut", common=["sweet chestnut", "ægte kastanje"], latin=["Castanea sativa"], kind="tree", h=12, w=10, trunk=0.28, crown=0.85, blobs=10, bark=BARK_DARK, leaf=[GREEN_DARK, GREEN], fruit=None),
    dict(slug="euro-japanese-chestnut", common=["euro-japanese", "chestnut hybrid"], latin=["Castanea"], kind="tree", h=9, w=8, trunk=0.28, crown=0.85, blobs=9, bark=BARK_DARK, leaf=[GREEN_DARK, GREEN], fruit=None),
    dict(slug="oak", common=["oak"], latin=["Quercus robur", "Quercus petraea", "Quercus"], kind="tree", h=15, w=12, trunk=0.3, crown=0.8, blobs=12, bark=BARK_GREY, leaf=[GREEN_DARK, GREEN], fruit=None),
    dict(slug="black-alder", common=["alder", "rødel"], latin=["Alnus glutinosa", "Alnus"], kind="tree", h=15, w=7, trunk=0.3, crown=1.5, blobs=9, bark=BARK_DARK, leaf=[GREEN_DARK, GREEN_BLUE], fruit=None),
    dict(slug="mulberry", common=["mulberry", "morbær"], latin=["Morus alba", "Morus nigra", "Morus"], kind="tree", h=7, w=7, trunk=0.25, crown=0.7, blobs=8, bark=BARK, leaf=[GREEN_LIGHT, GREEN], fruit=((0.25, 0.05, 0.12), 18)),
    dict(slug="apple", common=["apple", "æble"], latin=["Malus domestica", "Malus"], kind="tree", h=4, w=3.5, trunk=0.25, crown=0.8, blobs=7, bark=BARK, leaf=[GREEN, GREEN_LIGHT], fruit=((0.75, 0.12, 0.10), 22)),
    dict(slug="pear", common=["pear", "pære"], latin=["Pyrus communis", "Pyrus"], kind="tree", h=5, w=3.5, trunk=0.22, crown=1.25, blobs=7, bark=BARK_DARK, leaf=[GREEN_DARK, GREEN], fruit=((0.70, 0.68, 0.22), 18)),
    dict(slug="plum", common=["plum", "blomme"], latin=["Prunus domestica"], kind="tree", h=4.5, w=4, trunk=0.25, crown=0.85, blobs=7, bark=BARK_DARK, leaf=[GREEN, GREEN_DARK], fruit=((0.30, 0.12, 0.35), 20)),
    dict(slug="sweet-cherry", common=["sweet cherry", "sødkirsebær"], latin=["Prunus avium"], kind="tree", h=7, w=5, trunk=0.3, crown=1.15, blobs=8, bark=(0.38, 0.22, 0.18), leaf=[GREEN, GREEN_LIGHT], fruit=((0.60, 0.04, 0.08), 22)),
    dict(slug="sour-cherry", common=["sour cherry", "morel"], latin=["Prunus cerasus"], kind="tree", h=4, w=3.5, trunk=0.22, crown=0.85, blobs=7, bark=(0.38, 0.22, 0.18), leaf=[GREEN, GREEN_LIGHT], fruit=((0.72, 0.06, 0.08), 22)),
    dict(slug="poplar", common=["poplar", "poppel"], latin=["Populus"], kind="columnar", h=20, w=6, trunk=0.2, crown=2.6, blobs=10, bark=BARK_GREY, leaf=[GREEN_LIGHT, GREEN], fruit=None),
    dict(slug="hybrid-larch", common=["larch", "lærk"], latin=["Larix", "Larix x marschlinsii", "Larix decidua", "Larix kaempferi"], kind="conifer", h=18, w=6, trunk=0.15, crown=0, blobs=0, bark=BARK, leaf=[(0.30, 0.48, 0.22), (0.24, 0.40, 0.18)], fruit=None),
    dict(slug="willow", common=["willow"], latin=["Salix viminalis", "Salix"], kind="coppice", h=5, w=2.2, trunk=0, crown=0, blobs=0, bark=(0.45, 0.35, 0.20), leaf=[(0.38, 0.52, 0.30), (0.30, 0.46, 0.26)], fruit=None),
    dict(slug="hazel", common=["hazel", "hassel"], latin=["Corylus avellana", "Corylus"], kind="shrub", h=5, w=4, stems=7, crown=1.0, blobs=9, bark=BARK, leaf=[GREEN, GREEN_LIGHT], fruit=None),
    dict(slug="elderberry", common=["elder", "hyld"], latin=["Sambucus nigra", "Sambucus"], kind="shrub", h=4, w=4, stems=6, crown=0.8, blobs=8, bark=BARK_GREY, leaf=[GREEN, GREEN_DARK], fruit=((0.10, 0.05, 0.12), 20)),
    dict(slug="serviceberry", common=["serviceberry", "saskatoon", "bærmispel"], latin=["Amelanchier alnifolia", "Amelanchier lamarckii", "Amelanchier"], kind="shrub", h=4, w=3, stems=5, crown=1.0, blobs=7, bark=BARK_GREY, leaf=[GREEN, GREEN_BLUE], fruit=((0.20, 0.10, 0.30), 18)),
    dict(slug="autumn-olive", common=["autumn olive", "sølvblad"], latin=["Elaeagnus umbellata", "Elaeagnus"], kind="shrub", h=4, w=4.5, stems=6, crown=0.75, blobs=9, bark=BARK_GREY, leaf=[SILVER, (0.48, 0.56, 0.44)], fruit=((0.75, 0.15, 0.12), 24)),
    dict(slug="sea-buckthorn", common=["sea buckthorn", "havtorn"], latin=["Hippophae rhamnoides", "Hippophae"], kind="shrub", h=3.5, w=2.5, stems=6, crown=1.3, blobs=8, bark=BARK_DARK, leaf=[SILVER, (0.50, 0.58, 0.48)], fruit=((0.95, 0.50, 0.08), 30)),
    dict(slug="aronia", common=["aronia", "chokeberr", "surbær"], latin=["Aronia melanocarpa", "Aronia prunifolia", "Aronia"], kind="shrub", h=2, w=1.8, stems=6, crown=0.9, blobs=7, bark=BARK, leaf=[GREEN_DARK, GREEN], fruit=((0.06, 0.05, 0.08), 22)),
    dict(slug="haskap", common=["haskap", "honeyberry", "blåbærgedeblad"], latin=["Lonicera caerulea"], kind="shrub", h=1.5, w=1.4, stems=6, crown=0.9, blobs=6, bark=BARK, leaf=[GREEN_BLUE, GREEN], fruit=((0.18, 0.20, 0.45), 18)),
    dict(slug="blueberry", common=["blueberry", "blåbær"], latin=["Vaccinium corymbosum", "Vaccinium"], kind="shrub", h=1.6, w=1.4, stems=7, crown=0.95, blobs=6, bark=(0.45, 0.25, 0.20), leaf=[GREEN_BLUE, GREEN], fruit=((0.22, 0.28, 0.55), 20)),
    dict(slug="blackcurrant", common=["blackcurrant", "black currant", "solbær"], latin=["Ribes nigrum"], kind="shrub", h=1.5, w=1.4, stems=7, crown=0.85, blobs=6, bark=BARK, leaf=[GREEN, GREEN_LIGHT], fruit=((0.05, 0.04, 0.07), 20)),
    dict(slug="redcurrant", common=["redcurrant", "red currant", "ribs"], latin=["Ribes rubrum"], kind="shrub", h=1.5, w=1.3, stems=7, crown=0.85, blobs=6, bark=BARK, leaf=[GREEN_LIGHT, GREEN], fruit=((0.80, 0.06, 0.06), 20)),
    dict(slug="gooseberry", common=["gooseberry", "stikkelsbær"], latin=["Ribes uva-crispa", "Ribes"], kind="shrub", h=1.2, w=1.2, stems=6, crown=0.8, blobs=6, bark=BARK, leaf=[GREEN, GREEN_LIGHT], fruit=((0.55, 0.70, 0.30), 16)),
]


def material(name, rgb):
    m = bpy.data.materials.get(name) or bpy.data.materials.new(name)
    m.use_nodes = True
    p = m.node_tree.nodes["Principled BSDF"]
    p.inputs["Base Color"].default_value = (*rgb, 1)
    p.inputs["Roughness"].default_value = 0.9
    p.inputs["Metallic"].default_value = 0.0
    m.diffuse_color = (*rgb, 1)  # viewport colour, for Blender's solid view
    return m


class Builder:
    """Collects parts into one bmesh; each face carries a material index."""

    def __init__(self, seed):
        self.bm = bmesh.new()
        self.mats = []
        self.rnd = random.Random(seed)

    def mat(self, name, rgb):
        key = (name, tuple(round(c, 3) for c in rgb))
        names = [k for k, _ in self.mats]
        if key not in names:
            self.mats.append((key, material(f"{name}_{len(self.mats)}_{abs(hash(key)) % 10000}", rgb)))
            names.append(key)
        return names.index(key)

    def _tag(self, geom, mi):
        for f in [g for g in geom if isinstance(g, bmesh.types.BMFace)]:
            f.material_index = mi
            f.smooth = False

    def cylinder(self, a, b, r0, r1, mi, segs=6):
        """A tapered stem from point a to point b."""
        a, b = Vector(a), Vector(b)
        d = b - a
        res = bmesh.ops.create_cone(self.bm, cap_ends=True, segments=segs, radius1=r0, radius2=r1, depth=d.length)
        verts = res["verts"]
        rot = Vector((0, 0, 1)).rotation_difference(d.normalized()).to_matrix().to_4x4()
        bmesh.ops.transform(self.bm, matrix=rot, verts=verts)
        bmesh.ops.translate(self.bm, vec=(a + b) / 2, verts=verts)
        self._tag(set(f for v in verts for f in v.link_faces), mi)

    def blob(self, c, size, mi, subdiv=2, jitter=0.12):
        """A lumpy ellipsoid leaf cluster; size = (rx, ry, rz)."""
        res = bmesh.ops.create_icosphere(self.bm, subdivisions=subdiv, radius=1.0)
        verts = res["verts"]
        for v in verts:
            k = 1 + self.rnd.uniform(-jitter, jitter)
            v.co = Vector((v.co.x * size[0] * k, v.co.y * size[1] * k, v.co.z * size[2] * k)) + Vector(c)
        self._tag(set(f for v in verts for f in v.link_faces), mi)

    def cone(self, base, h, r, mi, segs=8):
        res = bmesh.ops.create_cone(self.bm, cap_ends=True, segments=segs, radius1=r, radius2=0.0, depth=h)
        verts = res["verts"]
        for v in verts:
            v.co.x *= 1 + self.rnd.uniform(-0.08, 0.08)
            v.co.y *= 1 + self.rnd.uniform(-0.08, 0.08)
        bmesh.ops.translate(self.bm, vec=Vector(base) + Vector((0, 0, h / 2)), verts=verts)
        self._tag(set(f for v in verts for f in v.link_faces), mi)

    def fruit(self, centres, colour, n, r):
        """Fruit dots on the outside of the leaf clusters."""
        mi = self.mat("fruit", colour)
        for _ in range(n):
            (c, size) = self.rnd.choice(centres)
            th = self.rnd.uniform(0, 2 * math.pi)
            ph = self.rnd.uniform(math.radians(60), math.radians(130))  # sides and below, where fruit hangs
            p = Vector((math.sin(ph) * math.cos(th) * size[0], math.sin(ph) * math.sin(th) * size[1], math.cos(ph) * size[2])) * 1.04
            self.blob(Vector(c) + p, (r, r, r * 1.1), mi, subdiv=1, jitter=0.0)

    def finish(self, name):
        me = bpy.data.meshes.new(name)
        self.bm.normal_update()
        self.bm.to_mesh(me)
        self.bm.free()
        for _, m in self.mats:
            me.materials.append(m)
        ob = bpy.data.objects.new(name, me)
        bpy.context.scene.collection.objects.link(ob)
        return ob


def crown_clusters(b, s, base_z, top_z, w, leaf_mis):
    """Leaf clusters filling an ellipsoid crown from base_z to top_z, w wide."""
    rnd = b.rnd
    cz = (base_z + top_z) / 2
    rz = (top_z - base_z) / 2
    rx = w / 2
    centres = []
    n = s["blobs"]
    for i in range(n):
        if i == 0:
            c = Vector((0, 0, cz))
            size = (rx * 0.75, rx * 0.75, rz * 0.75)
        else:
            th = 2 * math.pi * i / (n - 1) + rnd.uniform(-0.3, 0.3)
            up = rnd.uniform(-0.45, 0.6)
            out = math.sqrt(max(0.0, 1 - up * up)) * rnd.uniform(0.45, 0.62)
            c = Vector((math.cos(th) * rx * out, math.sin(th) * rx * out, cz + up * rz * 0.55))
            k = rnd.uniform(0.42, 0.55)
            size = (rx * k, rx * k, rz * k)
        b.blob(c, size, leaf_mis[i % len(leaf_mis)])
        centres.append((c, size))
    return centres


def build(s):
    b = Builder(seed=s["slug"])
    bark = b.mat("bark", s["bark"])
    leaf = [b.mat("leaf", c) for c in s["leaf"]]
    h, w = s["h"], s["w"]
    centres = []
    if s["kind"] in ("tree", "columnar"):
        trunk_top = h * s["trunk"]
        crown_h = min(h - trunk_top, w * s["crown"]) if s["kind"] == "tree" else h - trunk_top
        base = h - crown_h
        b.cylinder((0, 0, 0), (0, 0, base + crown_h * 0.35), max(0.06, h * 0.03), max(0.03, h * 0.014), bark, segs=7)
        # two or three scaffold branches into the crown
        for i in range(3):
            th = 2 * math.pi * i / 3 + 0.4
            b.cylinder((0, 0, base * 0.95), (math.cos(th) * w * 0.22, math.sin(th) * w * 0.22, base + crown_h * 0.45), h * 0.012, h * 0.006, bark, segs=5)
        centres = crown_clusters(b, s, base, h, w, leaf)
    elif s["kind"] == "conifer":
        b.cylinder((0, 0, 0), (0, 0, h * 0.5), h * 0.02, h * 0.012, bark, segs=6)
        tiers = 4
        for i in range(tiers):
            z0 = h * (0.12 + i * 0.2)
            r = w / 2 * (1 - i * 0.2)
            b.cone((0, 0, z0), h - z0 if i == tiers - 1 else h * 0.38, r, leaf[i % len(leaf)], segs=9)
    elif s["kind"] == "coppice":
        n = 18
        for i in range(n):
            th = b.rnd.uniform(0, 2 * math.pi)
            lean = b.rnd.uniform(0.06, 0.22)
            top = Vector((math.cos(th) * w * lean * 2, math.sin(th) * w * lean * 2, h * b.rnd.uniform(0.8, 1.0)))
            b.cylinder((0, 0, 0.15), top, 0.025, 0.012, bark, segs=4)
            b.blob(top * 0.75, (w * 0.17, w * 0.17, h * 0.2), leaf[i % 2], subdiv=1, jitter=0.1)
    elif s["kind"] == "shrub":
        n = s["stems"]
        crown_base = h * 0.06
        for i in range(n):
            th = 2 * math.pi * i / n + b.rnd.uniform(-0.3, 0.3)
            top = Vector((math.cos(th) * w * 0.25, math.sin(th) * w * 0.25, h * b.rnd.uniform(0.45, 0.6)))
            b.cylinder((math.cos(th) * 0.04 * w, math.sin(th) * 0.04 * w, 0), top, max(0.012, h * 0.012), max(0.008, h * 0.006), bark, segs=4)
        centres = crown_clusters(b, s, crown_base, h, w, leaf)
        # low clusters so the bush reaches the ground rather than standing on its stems
        for i in range(4):
            th = 2 * math.pi * i / 4 + 0.5
            c = Vector((math.cos(th) * w * 0.2, math.sin(th) * w * 0.2, h * 0.22))
            size = (w * 0.26, w * 0.26, h * 0.2)
            b.blob(c, size, leaf[(i + 1) % len(leaf)])
    if s.get("fruit") and centres:
        colour, n = s["fruit"]
        b.fruit(centres[1:] or centres, colour, n, r=max(0.05, min(0.14, h * 0.022)))
    return b.finish(s["slug"])


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    index = {}
    for s in SPECIES:
        bpy.ops.wm.read_factory_settings(use_empty=True)
        ob = build(s)
        tris = sum(len(p.vertices) - 2 for p in ob.data.polygons)
        bpy.ops.object.select_all(action="DESELECT")
        ob.select_set(True)
        bpy.context.view_layer.objects.active = ob
        path = OUT / f"{s['slug']}.glb"
        bpy.ops.export_scene.gltf(filepath=str(path), export_format="GLB", use_selection=True, export_yup=True,
                                  export_apply=True, export_normals=True, export_texcoords=False)
        index[s["slug"]] = {"latin": s["latin"], "common": s["common"], "height": s["h"], "width": s["w"]}
        print(f"{s['slug']:24s} {tris:5d} triangles  {path.stat().st_size // 1024} KB", file=sys.stderr)
    (OUT / "index.json").write_text(json.dumps(index, indent=1) + "\n")


if __name__ == "__main__":
    main()

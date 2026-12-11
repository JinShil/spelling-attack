"""Freeze Pioneer's flight meshes in Blender 4.0 and export named, centered GLB nodes."""
import sys
from pathlib import Path

import bmesh
import bpy
from mathutils import Matrix, Vector

source = Path(sys.argv[-1]).resolve()


def normalize(mesh, extent, axis=None):
    points = [v.co for v in mesh.vertices]
    low = Vector([min(p[i] for p in points) for i in range(3)])
    high = Vector([max(p[i] for p in points) for i in range(3)])
    span = high - low
    scale = extent / (span[axis] if axis is not None else max(span))
    mesh.transform(Matrix.Scale(scale, 4) @ Matrix.Translation(-(high + low) / 2))


def fit_receiver(gun, materials):
    # The original cannon is an external turret with an open back. Close the mount
    # on the pilot-facing side and add breech rails visible from the seat.
    shell = bmesh.new()
    shell.from_mesh(gun.data)
    uv = shell.loops.layers.uv.verify()

    def plate(finish, rings, x=0, z=0):
        if finish not in materials:
            materials[finish] = bpy.data.materials.new("Flight-" + finish)
        if materials[finish].name not in gun.data.materials:
            gun.data.materials.append(materials[finish])
        index = gun.data.materials.find(materials[finish].name)
        profile = [(-.70, 1), (.70, 1), (1, .59), (1, -.60), (.70, -1), (-.70, -1), (-1, -.60), (-1, .59)]
        loops = [[shell.verts.new((x + w*px, y, z + h*pz)) for px, pz in profile] for y, w, h in rings]
        faces = [shell.faces.new(loops[0]), shell.faces.new(loops[-1][::-1])]
        for rear, front in zip(loops, loops[1:]):
            for i in range(8):
                j = (i+1) % 8
                faces.append(shell.faces.new([rear[j], rear[i], front[i], front[j]]))
        for face in faces:
            face.material_index = index
        bmesh.ops.recalc_face_normals(shell, faces=faces)
        if finish == "receiver":
            # Wrap the Kanara's stamped access panel over the top and sides of the breech.
            for face in faces:
                face.normal_update()
                axis = max(range(3), key=lambda i: abs(face.normal[i]))
                for loop in face.loops:
                    px, py, pz = loop.vert.co
                    across, length, height = (px + .35) / .70, (py + 1.14) / .80, (pz + .285) / .52
                    loop[uv].uv = ((length, height), (across, height), (across, length))[axis]

    plate("receiver", [(-1.14,.34,.23), (-1.04,.35,.25), (-.64,.33,.26), (-.46,.29,.22), (-.34,.23,.17)], z=-.024)
    plate("collar", [(-.58,.329,.25), (-.55,.333,.253), (-.51,.32,.248)], z=-.024)
    for side in (-1, 1):
        plate("rail", [(-1.10,.034,.014), (-1.04,.043,.025), (-.69,.036,.021), (-.62,.023,.011)], x=side*.175, z=.226)
    for y in (-.94, -.86, -.78):
        plate("rail", [(y,.092,.009), (y+.022,.092,.012)], z=.238)
    plate("amber", [(-1.05,.059,.008), (-.99,.059,.008)], z=.235)
    shell.to_mesh(gun.data)
    shell.free()


def export(file):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.wm.collada_import(filepath=str(file))
    bpy.context.scene.frame_set(0)
    craft = file.parent.name
    originals = list(bpy.context.scene.objects)
    materials = {}

    def copy_part(obj):
        deps = bpy.context.evaluated_depsgraph_get()
        evaluated = obj.evaluated_get(deps)
        mesh = bpy.data.meshes.new_from_object(evaluated, preserve_all_data_layers=True, depsgraph=deps)
        mesh.transform(evaluated.matrix_world)
        if evaluated.matrix_world.to_3x3().determinant() < 0:
            mesh.flip_normals()
        uv = mesh.uv_layers.active
        if uv:
            active_name = uv.name
            for layer in list(mesh.uv_layers):
                if layer.name != active_name:
                    mesh.uv_layers.remove(layer)
            mesh.uv_layers[active_name].name = "UVMap"
        key = "hull"
        if craft == "sinonatrix" and obj.name.startswith(("S1_", "S2_")):
            key = "engine"
        if craft == "wave" and obj.name.startswith("glow"):
            key = "glow"
        if key not in materials:
            materials[key] = bpy.data.materials.new("Flight-" + key)
        mesh.materials.clear()
        mesh.materials.append(materials[key])
        for poly in mesh.polygons:
            poly.material_index = 0
        part = bpy.data.objects.new("Flight part", mesh)
        bpy.context.collection.objects.link(part)
        return part

    parts = []
    fittings = []
    for obj in originals:
        if obj.type != "MESH":
            continue
        name = obj.name.lower()
        if any(word in name for word in ("wheel", "piston", "gearstand", "gear_f_", "leg_", "foot_", "decal")):
            continue
        parts.append(copy_part(obj))
        if craft == "kanara" and name in ("fuselage_hi", "cannonhead_hi"):
            fitting = copy_part(obj)
            fitting.name = "Gun" if name == "cannonhead_hi" else "Foredeck"
            if fitting.name == "Foredeck":
                shell = bmesh.new()
                shell.from_mesh(fitting.data)
                bmesh.ops.bisect_plane(shell, geom=list(shell.verts) + list(shell.edges) + list(shell.faces),
                                       plane_co=(0, 1.4, 0), plane_no=(0, 1, 0), clear_inner=True)
                bmesh.ops.bisect_plane(shell, geom=list(shell.verts) + list(shell.edges) + list(shell.faces),
                                       plane_co=(0, 0, .55), plane_no=(0, 0, 1), clear_inner=True)
                shell.to_mesh(fitting.data)
                shell.free()
            normalize(fitting.data, 1.5, axis=1)
            if fitting.name == "Foredeck":
                fitting.data.transform(Matrix.Diagonal(Vector((1.35, 1, .36, 1))))
            else:
                fit_receiver(fitting, materials)
            fittings.append(fitting)

    bpy.ops.object.select_all(action="DESELECT")
    for part in parts:
        part.select_set(True)
    bpy.context.view_layer.objects.active = parts[0]
    bpy.ops.object.join()
    hull = bpy.context.object
    hull.name = "Exterior"
    normalize(hull.data, 2.85)
    if craft != "kanara":
        distant = hull.copy()
        distant.data = hull.data.copy()
        distant.name = "Distant"
        bpy.context.collection.objects.link(distant)
        bpy.context.view_layer.objects.active = distant
        reduction = distant.modifiers.new("Distant silhouette", "DECIMATE")
        reduction.ratio = .28
        bpy.ops.object.modifier_apply(modifier=reduction.name)
        distant.select_set(True)
    for fitting in fittings:
        fitting.select_set(True)
    bpy.ops.export_scene.gltf(filepath=str(file.parent / "geometry.glb"), export_format="GLB",
                              use_selection=True, export_animations=False, export_cameras=False,
                              export_lights=False, export_yup=True)


for craft, filename in (("kanara", "kanara_hi.dae"), ("sinonatrix", "sinonatrix_med.dae"),
                        ("wave", "wave.dae"), ("skipjack", "skipjack_med.dae")):
    export(source / craft / filename)

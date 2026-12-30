"""Sorot project <-> every image format Datumaro knows. Datumaro does the reading and writing; this file only maps shapes and says what a format cannot hold."""
import json, os
import numpy as np
import datumaro as dm
from datumaro.components.annotation import (AnnotationType as T, Bbox, Caption, Cuboid3d, Label, LabelCategories, Mask, MaskCategories, Points, PointsCategories, Polygon, PolyLine, RotatedBbox)
from datumaro.components.environment import DEFAULT_ENVIRONMENT as ENV
from datumaro.components.media import Image, PointCloud

# What each format keeps, measured by probe.py. Everything else is reported before the file is made.
HOLDS = {
 'cifar': 'class1', 'cityscapes': 'mask', 'coco': 'bbox polygon mask caption', 'coco_image_info': '', 'coco_instances': 'bbox polygon mask', 'coco_person_keypoints': 'keypoints', 'coco_captions': 'caption', 'coco_labels': 'class', 'coco_panoptic': 'mask', 'coco_stuff': 'bbox mask',
 'cvat': 'class bbox obb polygon polyline mask', 'imagenet': 'class', 'imagenet_txt': 'class', 'kitti_segmentation': 'mask', 'kitti_detection': 'bbox', 'kitti_raw': 'cuboid', 'label_me': 'bbox polygon mask', 'lfw': 'class1 landmarks', 'mnist': 'class1', 'mnist_csv': 'class1', 'open_images': 'class bbox',
 'voc': 'class bbox mask', 'voc_classification': 'class', 'voc_detection': 'bbox', 'voc_segmentation': 'mask', 'voc_instance_segmentation': 'mask', 'voc_action': 'bbox actions', 'voc_layout': 'bbox parts', 'tf_detection_api': 'bbox mask', 'yolo': 'bbox', 'yolo_ultralytics': 'bbox',
 'dota': 'obb', 'mot_seq_gt': 'bbox', 'camvid': 'mask', 'wider_face': 'bbox', 'icdar_word_recognition': 'caption', 'sly_pointcloud': 'cuboid', 'datumaro': 'class bbox polygon polyline mask keypoints caption cuboid', 'arrow': 'class bbox polygon polyline mask keypoints caption cuboid'}
READER = {'mot_seq_gt': 'mot_seq', 'yolo_ultralytics': 'yolo'}
NEEDS = {'mnist': (28, 28), 'mnist_csv': (28, 28), 'cifar': (32, 32)}
def rle(counts, w, h):  # Sorot masks run down the columns, like COCO
    z = np.zeros(w * h, bool); at, on = 0, False
    for c in counts: z[at:at + c] = on; at += c; on = not on
    return z.reshape(w, h).T
def runs(m):
    f = np.concatenate([[False], np.asarray(m, bool).T.ravel()]); e = np.flatnonzero(f[1:] != f[:-1]); return np.diff(np.concatenate([[0], e, [f.size - 1]])).tolist()
def fill(rings, w, h):
    import cv2
    z = np.zeros((h, w), np.uint8); cv2.fillPoly(z, [np.round(np.array(r)).astype(np.int32) for r in rings], 1); return z.astype(bool)
def corners(a):
    c, s = np.cos(np.radians(a['angle'])), np.sin(np.radians(a['angle'])); return [[a['cx'] + x * c - y * s, a['cy'] + x * s + y * c] for x, y in [(-a['w'] / 2, -a['h'] / 2), (a['w'] / 2, -a['h'] / 2), (a['w'] / 2, a['h'] / 2), (-a['w'] / 2, a['h'] / 2)]]
def around(pts): p = np.array(pts); (x, y), (u, v) = p.min(0), p.max(0); return dict(x=float(x), y=float(y), w=float(u - x), h=float(v - y))
def adapt(a, holds, size):
    """Change a shape into the closest one the format can hold. Returns (annotation or None, note or None)."""
    t = a['type']; w, h = size
    if t == 'text': return (a, None) if 'caption' in holds and a.get('name', 'caption') == 'caption' else (None, 'caption hilang')
    if t == 'class': return (a, None) if {'class', 'class1'} & holds else (None, 'label gambar hilang')
    if t == 'keypoints': return (a, None) if {'keypoints', 'landmarks'} & holds else (None, 'titik hilang')
    if t == 'cuboid': return (a, None) if 'cuboid' in holds else (None, 'balok 3D hilang')
    holes = t == 'polygon' and len(a['rings']) > 1
    if t in holds and not holes: return a, None
    pts = a.get('rings', [[]])[0] or a.get('points') or (corners(a) if t == 'obb' else None)
    if t == 'obb' and 'polygon' in holds: return {**a, 'type': 'polygon', 'rings': [corners(a)]}, 'kotak miring jadi poligon'
    if t in ('polygon', 'obb') and 'mask' in holds: return {**a, 'type': 'mask', 'counts': runs(fill(a.get('rings') or [pts], w, h))}, ('lubang poligon' if holes else 'bentuk') + ' jadi area piksel'
    if holes and 'polygon' in holds: return {**a, 'rings': a['rings'][:1]}, 'lubang poligon hilang'
    if t == 'bbox' and 'mask' in holds: q = a; return {**a, 'type': 'mask', 'counts': runs(fill([[[q['x'], q['y']], [q['x'] + q['w'] - 1, q['y']], [q['x'] + q['w'] - 1, q['y'] + q['h'] - 1], [q['x'], q['y'] + q['h'] - 1]]], w, h))}, 'kotak jadi area piksel'
    if 'bbox' in holds:
        if t == 'mask': ys, xs = np.nonzero(rle(a['counts'], w, h)); b = dict(x=float(xs.min()), y=float(ys.min()), w=float(np.ptp(xs) + 1), h=float(np.ptp(ys) + 1)) if len(xs) else None
        else: b = around(pts)
        return ({**a, 'type': 'bbox', **b}, 'bentuk jadi kotak') if b else (None, 'area kosong hilang')
    return None, {'bbox': 'kotak', 'polygon': 'poligon', 'mask': 'area', 'obb': 'kotak miring', 'polyline': 'garis'}.get(t, t) + ' hilang'
def holds(project, fmt):
    H = set(HOLDS[fmt].split())
    if fmt == 'tf_detection_api': H = {'mask'} if any(a['type'] in ('mask', 'polygon', 'obb') for i in project['items'] for a in i['anns']) else {'bbox'}  # one record cannot mix the two
    return H
def person(project, fmt):  # VOC action and layout are defined for people only
    k = [l for l, v in project.get('actions' if fmt == 'voc_action' else 'parts', {}).items() if v]
    if len(k) != 1: raise ValueError('Pilih satu label orang, lalu isi daftar ' + ('aksinya.' if fmt == 'voc_action' else 'bagian tubuhnya.'))
    return k[0]
def plan(project, fmt):
    """What will change, counted, without writing anything."""
    if fmt not in HOLDS: raise ValueError('Format tidak dikenal: ' + fmt)
    H, note = holds(project, fmt), {}
    for it in project['items']:
        z = (it.get('image', {}).get('width', 0), it.get('image', {}).get('height', 0)); n = 0
        for a in it['anns']:
            b, s = adapt(a, H, z); n += a['type'] == 'class'
            if s: note[s] = note.get(s, 0) + 1
            if b and fmt in ('voc_action', 'voc_layout') and b['label'] != person(project, fmt) and b['label'] not in project.get('parts', {}).get(person(project, fmt), []): note['kotak selain orang hilang'] = note.get('kotak selain orang hilang', 0) + 1
        if 'class1' in H and n > 1: note['hanya label pertama yang disimpan'] = note.get('hanya label pertama yang disimpan', 0) + n - 1
        if 'class1' in H and n == 0: note['gambar tanpa label dilewati'] = note.get('gambar tanpa label dilewati', 0) + 1
        if fmt in NEEDS and z != NEEDS[fmt]: note['gambar diperkecil ke %dx%d' % NEEDS[fmt]] = note.get('gambar diperkecil ke %dx%d' % NEEDS[fmt], 0) + 1
    return note
def export(project, fmt, out, media_dir='.'):
    if os.path.isdir(out) and os.listdir(out): raise ValueError('Folder tujuan harus kosong.')
    note, H, L = plan(project, fmt), holds(project, fmt), list(project['labels']); who = person(project, fmt) if fmt in ('voc_action', 'voc_layout') else None
    if 'mask' in H and 'latar' not in L: L = ['latar'] + L  # value 0 in a mask file means background
    if fmt.startswith('mnist') and any(not l.isdigit() for l in L): raise ValueError('MNIST hanya untuk label angka 0 sampai 9.')
    if fmt == 'coco_person_keypoints' and not project.get('skeleton'): raise ValueError('Atur nama titiknya dulu.')
    ix, items, cloud = {l: i for i, l in enumerate(L)}, [], 'cuboid' in H and fmt in ('kitti_raw', 'sly_pointcloud')
    for k, it in enumerate(project['items']):
        im = it.get('image') or {}; z = (im.get('width', 0), im.get('height', 0)); an, first = [], True
        for g, a in enumerate(it['anns'], 1):
            a, _ = adapt(a, H, z)
            if a is None or (who and a['label'] != who and not (fmt == 'voc_layout' and a['label'] in project['parts'][who])): continue
            t, l = a['type'], ix.get(a.get('label')); c = dict(label=l, id=g, group=g)
            if t == 'class':
                if 'class1' in H and not first: continue
                an.append(Label(l)); first = False
            elif t == 'bbox':
                at = {k2: k2 in a.get('actions', []) for k2 in project.get('actions', {}).get(a['label'], [])} if 'actions' in H else {}
                if fmt == 'mot_seq_gt': at['track_id'] = a.get('track', g)
                if a.get('part_of'): c['group'] = a['part_of']
                an.append(Bbox(a['x'], a['y'], a['w'], a['h'], attributes=at, **c))
            elif t == 'obb': an.append(RotatedBbox(a['cx'], a['cy'], a['w'], a['h'], a['angle'], **c))
            elif t == 'polygon': an.append(Polygon([v for p in a['rings'][0] for v in p], **c))
            elif t == 'polyline': an.append(PolyLine([v for p in a['points'] for v in p], **c))
            elif t == 'mask': an.append(Mask(rle(a['counts'], *z), **c))
            elif t == 'text': an.append(Caption(a['text']))
            elif t == 'keypoints':
                an.append(Points([v for p in a['points'] for v in p[:2]], [p[2] for p in a['points']], **({'label': l} if fmt == 'lfw' else c)))
                seen = [p[:2] for p in a['points'] if p[2]]
                if fmt == 'coco_person_keypoints' and seen: an.append(Bbox(*around(seen).values(), **c))
            elif t == 'cuboid': an.append(Cuboid3d(position=[a['x'], a['y'], a['z']], rotation=[0, 0, a['yaw']], scale=[a['l'], a['w'], a['h']], label=l, id=g, attributes={'track_id': a.get('track', g), 'occluded': False}))
        if 'class1' in H and first and fmt != 'lfw': continue
        path = os.path.join(media_dir, (it.get('cloud') or im)['file']); stem = os.path.splitext(os.path.basename(path))[0]
        if cloud: m = PointCloud.from_file(path=path)
        elif fmt in NEEDS or fmt in ('kitti_segmentation', 'tf_detection_api'):
            import cv2
            px = cv2.imread(path, 0 if fmt.startswith('mnist') else 1); m = Image.from_numpy(data=cv2.resize(px, NEEDS[fmt], interpolation=cv2.INTER_AREA) if fmt in NEEDS else px)
        else: m = Image.from_file(path=path, size=(z[1], z[0]))
        items.append(dm.DatasetItem(str(k) if fmt.startswith('mnist') else stem, subset='val' if it.get('split') == 'validation' else it.get('split', 'train'), media=m, annotations=an, attributes={'frame': k} if cloud or fmt.startswith('mot') else {'id': k + 1}))
    cat = {T.label: LabelCategories.from_iterable(L)}
    if 'mask' in H: cat[T.mask] = MaskCategories({i: tuple(int(x) for x in np.random.default_rng(i).integers(40, 255, 3)) if i else (0, 0, 0) for i in range(len(L))})
    if 'keypoints' in H and project.get('skeleton'): s = project['skeleton']; cat[T.points] = PointsCategories.from_iterable([(i, s['names'], {(a - 1, b - 1) for a, b in s['edges']}) for i in range(len(L))])
    opt = {'save_masks': 'mask' in H} if fmt == 'tf_detection_api' else {}
    if who: L2 = ['person' if l == who else l for l in L]; cat[T.label] = LabelCategories.from_iterable(L2)
    if who: opt['label_map'] = {'person': [None, project['parts'][who] if fmt == 'voc_layout' else [], project['actions'][who] if fmt == 'voc_action' else []]}
    dm.Dataset.from_iterable(items, categories=cat, media_type=PointCloud if cloud else Image).export(out, fmt, save_media=True, **opt)
    if fmt == 'kitti_detection':  # KITTI files do not list their labels, so each split would guess its own
        with open(os.path.join(out, 'dataset_meta.json'), 'w') as f: json.dump({'label_map': {str(i): l for i, l in enumerate(L)}}, f)
    return note
def detect(path): return dm.Dataset.detect(path)
def load(path, fmt=None):
    fmt = fmt or detect(path); ds = dm.Dataset.import_from(path, READER.get(fmt, fmt)); C = ds.categories(); names = [c.name for c in C[T.label]] if T.label in C else []; items = []
    for it in ds:
        s = getattr(it.media, 'size', None) if it.media is not None and not isinstance(it.media, PointCloud) else None; o = {'id': it.id, 'split': {'val': 'validation'}.get(it.subset, it.subset), 'anns': []}
        if s: o['image'] = {'file': os.path.basename(getattr(it.media, 'path', '') or it.id), 'width': s[1], 'height': s[0]}
        for a in it.annotations:
            l = names[a.label] if getattr(a, 'label', None) is not None else None; t = a.type
            if t == T.label: r = dict(type='class', label=l)
            elif t == T.bbox:
                r = dict(type='bbox', label=l, x=a.x, y=a.y, w=a.w, h=a.h); act = [k for k, v in a.attributes.items() if v is True and k not in ('occluded', 'truncated', 'difficult', 'is_crowd', 'outside')]; r.update({'actions': act} if act else {})
            elif t == T.rotated_bbox: r = dict(type='obb', label=l, cx=a.cx, cy=a.cy, w=a.w, h=a.h, angle=a.r)
            elif t == T.polygon: r = dict(type='polygon', label=l, rings=[np.array(a.points).reshape(-1, 2).tolist()])
            elif t == T.polyline: r = dict(type='polyline', label=l, points=np.array(a.points).reshape(-1, 2).tolist())
            elif t == T.mask:
                if l in ('latar', 'background', 'unlabeled', None) and fmt != 'segment_anything': continue
                r = dict(type='mask', label=l, counts=runs(a.image))
            elif t == T.caption: r = dict(type='text', name='caption', text=a.caption)
            elif t == T.points: r = dict(type='keypoints', label=l, points=[[*p, int(v)] for p, v in zip(np.array(a.points).reshape(-1, 2).tolist(), a.visibility)])
            elif t == T.cuboid_3d: r = dict(type='cuboid', label=l, **dict(zip('xyz', a.position)), **dict(zip('lwh', a.scale)), yaw=a.rotation[2])
            else: raise ValueError('Bentuk ini belum dikenal Sorot: ' + t.name)
            o['anns'].append(r)
        items.append(o)
    return {'labels': [n for n in names if n not in ('latar', 'background')], 'items': items, 'format': fmt}

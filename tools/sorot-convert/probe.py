"""Export one kind of annotation at a time to every Datumaro format, read it back, and measure what survived."""
import json, os, shutil, sys, tempfile, warnings, logging
os.environ['TF_CPP_MIN_LOG_LEVEL']='3'; warnings.filterwarnings('ignore'); logging.disable(logging.CRITICAL)
import numpy as np
import datumaro as dm
from datumaro.components.annotation import *
from datumaro.components.environment import DEFAULT_ENVIRONMENT as ENV
from datumaro.components.media import Image, PointCloud
L=['latar','mobil','orang','bercak']
rng=np.random.default_rng(3)
def img(h=60,w=80): return Image.from_numpy(data=rng.integers(0,255,(h,w,3),dtype=np.uint8).astype(np.uint8))
def m(h=60,w=80,x=10,y=12,a=30,b=20): z=np.zeros((h,w),bool); z[y:y+b,x:x+a]=1; return z
G=dict(id=1,group=1)
KINDS={
 'label':[Label(1)], 'labels':[Label(1),Label(2)], 'bbox':[Bbox(10,12,30,20,label=1,**G)], 'polygon':[Polygon([10,12,40,12,40,32,25,40],label=1,**G)],
 'mask':[Mask(m(),label=1,**G)], 'points':[Points([10,12,20,22,30,32],[2,2,1],label=1,**G),Bbox(8,10,30,30,label=1,**G)], 'polyline':[PolyLine([10,12,40,12,40,32],label=1,**G)],
 'obb':[RotatedBbox(40,30,30,16,20,label=1,**G)], 'caption':[Caption('Dua mobil di jalan')], 'ellipse':[Ellipse(10,12,40,32,label=1,**G)], 'cuboid':[Cuboid3d(position=[1.6,.9,.7],rotation=[0,0,.3],scale=[4.2,1.9,1.5],label=1,**G)]}
def box(a): return a.get_bbox()
def iou(p,q):
    w=min(p[0]+p[2],q[0]+q[2])-max(p[0],q[0]); h=min(p[1]+p[3],q[1]+q[3])-max(p[1],q[1]); i=max(0,w)*max(0,h); return i/(p[2]*p[3]+q[2]*q[3]-i)
def same(k,A,B,la,lb):
    want=A[0]; out=[b for b in B if b.type==want.type]
    if not out: return 'jadi '+'+'.join(sorted({b.type.name for b in B})) if B else 'hilang'
    nm=lambda a,l: l[a.label] if getattr(a,'label',None) is not None else None
    b=out[0]
    if k in('label','labels'): return 'utuh' if sorted(nm(x,la) for x in A)==sorted(nm(x,lb) for x in out) else ('sebagian' if len(out)<len(A) else 'label beda')
    if k=='caption': return 'utuh' if b.caption==want.caption else 'beda'
    if k=='cuboid': return 'utuh' if np.allclose(b.position,want.position,atol=.02) and np.allclose(b.scale,want.scale,atol=.02) and np.allclose(b.rotation,want.rotation,atol=.02) else 'beda'
    lab='' if nm(want,la)==nm(b,lb) else ', label hilang'
    if k=='points': ok=len(b.points)==len(want.points) and np.allclose(b.points,want.points,atol=1.01); v=list(map(int,b.visibility))==list(map(int,want.visibility)); return ('utuh' if v else 'tanpa status terlihat') +lab if ok else 'beda'+lab
    if k=='obb': return ('utuh' if np.allclose([b.cx,b.cy,b.w,b.h],[40,30,30,16],atol=.6) and abs((b.r-20)%180)<1.5 else 'beda')+lab
    if k=='mask':
        u=np.zeros_like(want.image); 
        for x in out:
            if nm(x,lb)==nm(want,la) or lab: u=u|x.image.astype(bool)
        i=(u&want.image).sum()/(u|want.image).sum(); return ('utuh' if i>.98 else f'beda {i:.2f}')+lab
    return ('utuh' if iou(box(want),box(b))>.95 else 'geser')+lab
def run(fmt,k,opt):
    anns=KINDS[k]; pc=k=='cuboid'; small=fmt.startswith(('cifar','mnist'))
    med=PointCloud.from_bytes(data=PCD) if pc else (img(28,28) if fmt.startswith('mnist') else img(32,32) if small else img())
    cats={AnnotationType.label:LabelCategories.from_iterable(L)}
    if k=='points': cats[AnnotationType.points]=PointsCategories.from_iterable([(i,['a','b','c'],{(0,1)}) for i in range(4)])
    if k in('mask','polygon'): cats[AnnotationType.mask]=MaskCategories({i:(i*50,i*20,255-i*40) if i else (0,0,0) for i in range(4)})
    ds=dm.Dataset.from_iterable([dm.DatasetItem('a1',subset='train',media=med,annotations=anns,attributes={'frame':0} if pc else {'frame':1})],categories=cats,media_type=PointCloud if pc else Image)
    d=tempfile.mkdtemp()
    try:
        ds.export(d,fmt,save_media=True,**opt)
        r=dm.Dataset.import_from(d,READ.get(fmt,fmt)); it=[i for i in r]
        if not it: return 'tidak terbaca'
        B=[a for i in it for a in i.annotations]; lb=[c.name for c in r.categories()[AnnotationType.label]] if AnnotationType.label in r.categories() else []
        return same(k,anns,B,L,lb)
    except Exception as e: return 'gagal: '+(type(e).__name__+' '+str(e)).replace('\n',' ')[:90]
    finally: shutil.rmtree(d,ignore_errors=True)
PCD=b"""# .PCD v.7
VERSION .7
FIELDS x y z intensity
SIZE 4 4 4 4
TYPE F F F F
COUNT 1 1 1 1
WIDTH 2
HEIGHT 1
VIEWPOINT 0 0 0 1 0 0 0
POINTS 2
DATA ascii
0 0 0 0
1 1 1 0
"""
READ={'mot_seq_gt':'mot_seq','mots_png':'mots','voc_instance_segmentation':'voc_instance_segmentation'}
OPT={'tf_detection_api':{'save_masks':True}}
if __name__=='__main__':
    F=sys.argv[1:] or sorted(ENV.exporters); R={}
    for f in F:
        if f not in ENV.exporters: print(f,'TIDAK TERSEDIA'); continue
        R[f]={k:run(f,k,OPT.get(f,{})) for k in KINDS}; good={k:v for k,v in R[f].items() if not v.startswith(('hilang','gagal','tidak'))}; bad={k:v for k,v in R[f].items() if v.startswith(('gagal','tidak'))}
        print(f,good, 'ERR' if bad else '',{k:v[7:] for k,v in list(bad.items())[:2]} if len(bad)>8 or len(good)==0 else '',flush=True)
    json.dump(R,open('matrix.json','w'),indent=1)

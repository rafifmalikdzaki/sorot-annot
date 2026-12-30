import os, shutil, tempfile, warnings, logging; os.environ['TF_CPP_MIN_LOG_LEVEL']='3'; warnings.filterwarnings('ignore'); logging.disable(logging.CRITICAL)
import numpy as np, cv2, images as I
M=tempfile.mkdtemp(); R=np.random.default_rng(1)
for n,(w,h) in {'daun 1':(80,60),'d2':(64,48)}.items(): cv2.imwrite(f'{M}/{n}.png',R.integers(0,255,(h,w,3),dtype=np.uint8))
open(f'{M}/c1.pcd','wb').write(open('probe.py').read().split('PCD=b"""')[1].split('"""')[0].encode())
im=lambda f,w,h: dict(file=f,width=w,height=h)
P=dict(labels=['mobil','orang','kepala'],skeleton=dict(names=['a','b','c'],edges=[[1,2],[2,3]]),actions={'orang':['lari','duduk']},parts={'orang':['kepala']},items=[
 dict(id='d1',split='train',image=im('daun 1.png',80,60),anns=[dict(type='class',label='mobil'),dict(type='class',label='orang'),dict(type='bbox',label='orang',x=10,y=12,w=30,h=20,actions=['lari']),dict(type='obb',label='mobil',cx=40,cy=30,w=30,h=16,angle=20),dict(type='polygon',label='orang',rings=[[[10,10],[50,10],[50,50],[10,50]],[[20,20],[30,20],[30,30],[20,30]]]),dict(type='mask',label='mobil',counts=I.runs(np.pad(np.ones((10,12),bool),((40,10),(60,8))))),dict(type='keypoints',label='orang',points=[[10,12,2],[20,22,1],[0,0,0]]),dict(type='text',name='caption',text='Dua orang & "mobil"')]),
 dict(id='d2',split='validation',image=im('d2.png',64,48),anns=[dict(type='class',label='orang'),dict(type='bbox',label='mobil',x=5,y=6,w=20,h=10)])])
C=dict(labels=['mobil'],items=[dict(id='c1',cloud=dict(file='c1.pcd'),anns=[dict(type='cuboid',label='mobil',x=1.6,y=.9,z=.7,l=4.2,w=1.9,h=1.5,yaw=.3)])])
D=dict(labels=[str(i) for i in range(10)],items=[dict(id=n,image=im(f,*s),anns=[dict(type='class',label=l)]) for n,f,s,l in [('a','daun 1.png',(80,60),'7'),('b','d2.png',(64,48),'0')]])
LF=dict(labels=['Rani','Bima'],items=[dict(id='d1',image=im('daun 1.png',80,60),anns=[dict(type='class',label='Rani'),dict(type='keypoints',label='Rani',points=[[5,5,2],[15,5,2],[10,10,2],[6,15,2],[14,15,2]])])])
LY=dict(labels=['orang','kepala'],parts={'orang':['kepala']},items=[dict(id='d1',image=im('daun 1.png',80,60),anns=[dict(type='bbox',label='orang',x=10,y=12,w=30,h=40),dict(type='bbox',label='kepala',x=18,y=12,w=10,h=10,part_of=1)])])
n=ok=0; table={}
for f in I.HOLDS:
    src=C if f in('kitti_raw','sly_pointcloud') else D if f.startswith('mnist') else LF if f=='lfw' else LY if f=='voc_layout' else P; d=tempfile.mkdtemp(); o=d+'/o'; n+=1
    try:
        note=I.export(src,f,o,M); q=I.load(o,f); H=I.holds(src,f); want=[]
        for it in src['items']:
            got=[]; one=False
            for a in it['anns']:
                a,_=I.adapt(a,H,(it.get('image',{}).get('width',0),it.get('image',{}).get('height',0)))
                if a is not None and f.startswith('voc_') and f[4:] in('action','layout'):
                    if a['label']=='mobil': continue
                    a={**a,'label':'person' if a['label']=='orang' else a['label']}
                if a is None or (a['type']=='class' and 'class1' in H and one): continue
                one|=a['type']=='class'; got.append(a)
            want.append(got)
        def cnt(l): r={}; [r.__setitem__(a['type'],r.get(a['type'],0)+1) for a in l]; return r
        w=cnt(sum(want,[])); g=cnt(sum((i['anns'] for i in q['items']),[]))
        miss={k:(v,g.get(k,0)) for k,v in w.items() if g.get(k,0)<v and not(k=='mask' and g.get(k,0)>0)}
        labs={(a['type'],a.get('label')) for a in sum(want,[]) if a.get('label')}-{(a['type'],a.get('label')) for a in sum((i['anns'] for i in q['items']),[])}
        good=not miss and (not labs or f in('icdar_word_recognition',)) and len(q['items'])>=len([1 for x in want if x]); ok+=good
        print('OK ' if good else 'XX ',f,g,'| hilang',miss,labs if labs else '', '|',note,'' if good else len(q['items']))
    except Exception as e:
        c=e
        while c.__cause__ or c.__context__: c=c.__cause__ or c.__context__
        print('XX ',f,type(e).__name__,str(e)[:100],'|',repr(c)[:160])
    finally: shutil.rmtree(d,ignore_errors=True)
print(ok,'dari',n)

import tempfile, warnings, copy, numpy as np, others as O; warnings.filterwarnings('ignore')
t1='Bu Rani 😅 bilang "wifi" Gedung F sering putus.\nPak Bima setuju.'; at=lambda t,q,l,i: dict(type='span',id=i,label=l,start=t.index(q),end=t.index(q)+len(q))
TX=dict(labels=['Orang','Tempat','Keluhan'],items=[dict(id='a1',text=t1,anns=[at(t1,'Rani','Orang','s1'),at(t1,'Gedung F','Tempat','s2'),at(t1,'Gedung F sering putus','Keluhan','s3'),dict(type='relation',label='melapor',**{'from':'s1','to':'s3'}),dict(type='class',label='Negatif'),dict(type='text',name='terjemahan',text='Ms Rani says the "wifi" & <signal> 😅'),dict(type='qa',question='Di mana?',evidence=[dict(start=t1.index('Gedung F'),end=t1.index('Gedung F')+8)]),dict(type='qa',question='Kapan?',evidence=[])]),dict(id='a2',text='Kosong, "tanpa" sorotan',anns=[])])
AU=dict(items=[dict(id='r1',media=dict(file='r 1.wav',duration=16),anns=[dict(type='segment',start=5.8,end=8.4,speaker='Pak Dosen',text='Datanya "berapa" & <kapan>?'),dict(type='segment',start=3.5,end=6.3,speaker='Rani',text='Sudah, Pak 📚'),dict(type='segment',start=6.0,end=6.2,speaker='Rani')])])
SG=dict(items=[dict(id='e1',signal=dict(fs=250,data=np.sin(np.arange(2500)/20)),anns=[dict(type='event',at=2.4,label='Detak dini'),dict(type='event',at=1.0,label='Normal'),dict(type='segment',start=4,end=6.5,label='Bising')])])
vx=np.zeros((12,10,6),np.uint8); vx[2:6,3:5,1:4]=1; vx[8:10,6:9,2]=2
import pydicom; from pydicom.dataset import Dataset,FileMetaDataset; from pydicom.uid import generate_uid,ExplicitVRLittleEndian as E
def sl(n=6):
    st,se,fr=generate_uid(),generate_uid(),generate_uid(); o=[]
    for z in range(n):
        d=Dataset(); d.file_meta=FileMetaDataset(); d.file_meta.TransferSyntaxUID=E; d.SOPClassUID='1.2.840.10008.5.1.4.1.1.2'; d.SOPInstanceUID=generate_uid(); d.file_meta.MediaStorageSOPClassUID=d.SOPClassUID; d.file_meta.MediaStorageSOPInstanceUID=d.SOPInstanceUID
        for k,v in dict(PatientID='X',PatientName='X',PatientBirthDate='',PatientSex='O',StudyInstanceUID=st,SeriesInstanceUID=se,FrameOfReferenceUID=fr,StudyID='1',StudyDate='20260101',StudyTime='000000',AccessionNumber='',ReferringPhysicianName='',Modality='CT',SeriesNumber=1,InstanceNumber=z+1,Rows=10,Columns=12,PixelSpacing=[.7,.7],SliceThickness=1.2,ImagePositionPatient=[0,0,z*1.2],ImageOrientationPatient=[1,0,0,0,1,0],SamplesPerPixel=1,PhotometricInterpretation='MONOCHROME2',BitsAllocated=16,BitsStored=16,HighBit=15,PixelRepresentation=0,PositionReferenceIndicator='').items(): setattr(d,k,v)
        d.PixelData=bytes(240); o.append(d)
    return o
SC=dict(labels=['Batu','Kista'],items=[dict(id='ct1',voxels=vx,scan=np.zeros(vx.shape),affine=np.diag([-.7,-.7,1.2,1]),slices=sl(),anns=[])])
sig=lambda a: tuple(sorted((k,round(float(v),2) if isinstance(v,(int,float)) else str(v)) for k,v in a.items() if k not in('id','from','to','name','lang')))
ok=n=0
for f in O.HOLDS:
    P=copy.copy(TX if f in list(O.HOLDS)[:11] else AU if f in list(O.HOLDS)[11:18] else SG if f in('wfdb','edf','bids_events') else SC); n+=1; d=tempfile.mkdtemp()+'/o'
    try:
        note=O.write(P,f,d); Q={str(x['id']):x for x in O.read(f,d)}; H=set(O.HOLDS[f].split()); bad=[]
        for it in P['items']:
            q=Q.get(it['id']); 
            if q is None: bad.append('item hilang '+it['id']); continue
            if 'voxels' in it:
                if not (q['voxels']==it['voxels']).all(): bad.append('voxel')
                continue
            if 'text' in it and f not in('bio','hf_tokens') and q['text']!=it['text']: bad.append(('teks',q['text']))
            W=O.spans_flat(it)[0] if 'overlap' not in H and 'span' in H else O.sp(it) if 'span' in H else []; W=W+[a for a in it['anns'] if a['type'] in H and a['type']!='span']; W=copy.deepcopy(W); G=copy.deepcopy(q['anns'])
            for a in W:
                if a['type']=='segment' and 'speaker' in a:
                    if 'speaker' not in H: a.pop('speaker')
                    if 'words' not in H: a.pop('text',None)
                    if f in('kaldi','rttm'): a['speaker']=O.safe(a['speaker'])
            if f in('bio','hf_tokens'): W=[(a['label'],''.join(O.re.findall(r'\w|[^\w\s]',it['text'][a['start']:a['end']]))) for a in W]; G=[(a['label'],''.join(O.re.findall(r'\w|[^\w\s]',q['text'][a['start']:a['end']]))) for a in G]; same=sorted(W)==sorted(G)
            else: same=sorted(map(sig,W))==sorted(map(sig,G))
            if 'relation' in H and 'span' in H:
                tx=lambda x,i: next(it['text'][a['start']:a['end']] for a in x['anns'] if a.get('id')==i); r=lambda x: sorted((tx(x,a['from']),tx(x,a['to'])) for a in x['anns'] if a['type']=='relation'); same=same and r(it)==r(q)
            if not same: bad.append((W,G))
        ok+=not bad; print('XX' if bad else 'OK',f,note,bad if bad else '')
    except Exception as e: import traceback; print('XX',f,repr(e)[:200],traceback.format_exc().splitlines()[-3].strip()[:120])
print(ok,'dari',n)

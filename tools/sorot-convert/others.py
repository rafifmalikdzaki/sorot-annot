"""Text, sound, signal and scan formats. There is no single Datumaro for these, so each format uses the library its own field trusts, behind the same two calls: write and read.
Text positions are counted in characters (code points), never in bytes or UTF-16 units."""
import csv, io, json, os, re, xml.etree.ElementTree as ET
from collections import defaultdict
HOLDS = {
 'brat': 'span overlap relation', 'uima_xmi': 'span overlap relation class', 'bio': 'span', 'spacy': 'span', 'bioc_json': 'span overlap', 'label_studio': 'span overlap relation class text', 'doccano': 'span overlap relation class', 'hf_tokens': 'span', 'csv_class': 'class', 'squad': 'qa', 'tmx': 'text',
 'lhotse': 'segment overlap speaker words', 'kaldi': 'segment overlap speaker words', 'rttm': 'segment overlap speaker', 'elan': 'segment overlap speaker words', 'praat': 'segment speaker words', 'webvtt': 'segment overlap speaker words', 'srt': 'segment overlap words',
 'wfdb': 'event', 'edf': 'event segment', 'bids_events': 'event segment', 'nifti': 'mask3d', 'dicom_seg': 'mask3d', 'nnunet': 'mask3d'}
sp = lambda it: [a for a in it['anns'] if a['type'] == 'span']
def spans_flat(it):
    """Longest first; whatever overlaps a kept span is left out and counted."""
    keep, lost = [], 0
    for a in sorted(sp(it), key=lambda a: (a['start'] - a['end'], a['start'])):
        if any(a['start'] < b['end'] and b['start'] < a['end'] for b in keep): lost += 1
        else: keep.append(a)
    return sorted(keep, key=lambda a: a['start']), lost
def tokens(t): return [(m.start(), m.end()) for m in re.finditer(r'\w+|[^\w\s]', t)]
def tagged(it, rows=None):
    keep, _ = spans_flat(it); tk = tokens(it['text']); out = []
    for s, e in tk:
        a = next((a for a in keep if s < a['end'] and a['start'] < e), None); first = a and not any(p < s and p2 > a['start'] and p < a['end'] for p, p2 in tk if p < s)
        out.append((it['text'][s:e], 'O' if not a else ('B-' if first else 'I-') + a['label']))
    return out
def cut(it):  # spans that start or end inside a token get widened by token formats
    tk = tokens(it['text']); return sum(any(s < a['start'] < e or s < a['end'] < e for s, e in tk) for a in spans_flat(it)[0])
def untag(words, tags):
    text, pos, an, cur = '', 0, [], None
    for w, t in zip(words, tags):
        s = len(text) + (1 if text else 0); text += (' ' if text else '') + w
        if t[0] == 'B' or (t[0] == 'I' and (not cur or cur['label'] != t[2:])): cur = dict(type='span', label=t[2:], start=s, end=s + len(w)); an.append(cur)
        elif t[0] == 'I': cur['end'] = s + len(w)
        else: cur = None
    return text, an
def plan(P, fmt):
    H, n = set(HOLDS[fmt].split()), defaultdict(int)
    name = {'span': 'sorotan', 'class': 'label', 'relation': 'hubungan', 'text': 'tulisan', 'qa': 'tanya jawab', 'segment': 'potongan', 'event': 'penanda', 'mask3d': 'area 3D'}
    for it in P['items']:
        for a in it['anns']:
            if a['type'] not in H: n[name.get(a['type'], a['type']) + ' hilang'] += 1
            elif a['type'] == 'segment':
                if a.get('text') and 'words' not in H: n['isi ucapan hilang'] += 1
                if a.get('speaker') and 'speaker' not in H: n['nama pembicara hilang'] += 1
        if 'span' in H and 'overlap' not in H:
            k = spans_flat(it)[1]; n['sorotan bertumpuk hilang'] += k
            if fmt in ('bio', 'hf_tokens', 'spacy'): n['sorotan dilebarkan ke kata utuh'] += cut(it)
    return {k: v for k, v in n.items() if v}
def put(d, f, s, mode='w'):
    p = os.path.join(d, f); os.makedirs(os.path.dirname(p) or '.', exist_ok=True)
    with open(p, mode, **({} if 'b' in mode else {'encoding': 'utf-8', 'newline': ''})) as h: h.write(s)
    return p
def get(d, f):
    with open(os.path.join(d, f), encoding='utf-8', newline='') as h: return h.read()
safe = lambda s: re.sub(r'[^\w.-]', '_', str(s))
RUN = {}
def fmt(name):
    def add(c): RUN[name] = c; return c
    return add
def write(P, f, d):
    if os.path.isdir(d) and os.listdir(d): raise ValueError('Folder tujuan harus kosong.')
    n = plan(P, f); os.makedirs(d, exist_ok=True); RUN[f].write(P, d); return n
def read(f, d): return RUN[f].read(d)
R = lambda it: [a for a in it['anns'] if a['type'] == 'relation']

@fmt('brat')
class Brat:
    def write(P, d):
        for it in P['items']:
            ids = {id(a): f'T{i}' for i, a in enumerate(sp(it), 1)}; by = {a.get('id'): ids[id(a)] for a in sp(it)}; put(d, safe(it['id']) + '.txt', it['text']); L = []
            for a in sp(it):
                parts, p = [], a['start']  # brat cannot hold a line break inside one piece, so it is split there
                for line in it['text'][a['start']:a['end']].split('\n'): line and parts.append((p, p + len(line))); p += len(line) + 1
                L.append(f"{ids[id(a)]}\t{safe(a['label'])} {';'.join(f'{s} {e}' for s, e in parts)}\t{' '.join(it['text'][s:e] for s, e in parts)}")
            L += [f"R{i}\t{safe(a['label'])} Arg1:{by[a['from']]} Arg2:{by[a['to']]}" for i, a in enumerate(R(it), 1)]; put(d, safe(it['id']) + '.ann', '\n'.join(L) + '\n')
    def read(d):
        out = []
        for f in sorted(x for x in os.listdir(d) if x.endswith('.txt')):
            an = []
            for l in get(d, f[:-3] + 'ann').splitlines():
                if '\t' not in l: continue
                k, b = l.split('\t')[:2]
                if k[0] == 'T': lab, pos = b.split(' ', 1); q = [tuple(map(int, x.split())) for x in pos.split(';')]; an.append(dict(type='span', id=k, label=lab, start=q[0][0], end=q[-1][1]))
                elif k[0] == 'R': lab, a, c = b.split(); an.append(dict(type='relation', label=lab, **{'from': a.split(':')[1], 'to': c.split(':')[1]}))
            out.append(dict(id=f[:-4], text=get(d, f), anns=an))
        return out
@fmt('uima_xmi')
class Uima:
    def ts():
        import cassis; T = cassis.TypeSystem(); S = T.create_type('custom.Span', 'uima.tcas.Annotation'); T.create_feature(S, 'label', 'uima.cas.String'); Q = T.create_type('custom.Relation', 'uima.tcas.Annotation')
        for n, t in (('label', 'uima.cas.String'), ('Governor', 'custom.Span'), ('Dependent', 'custom.Span')): T.create_feature(Q, n, t)
        C = T.create_type('custom.Document', 'uima.tcas.Annotation'); T.create_feature(C, 'label', 'uima.cas.String'); return T, S, Q, C
    def write(P, d):
        import cassis; T, S, Q, C = Uima.ts(); T.to_xml(os.path.join(d, 'TypeSystem.xml'))
        for it in P['items']:
            c = cassis.Cas(typesystem=T); c.sofa_string = it['text']; c.sofa_mime = 'text/plain'; m = {}
            for a in sp(it): m[a.get('id', id(a))] = x = S(begin=a['start'], end=a['end'], label=a['label']); c.add(x)
            for a in R(it): c.add(Q(begin=m[a['to']].begin, end=m[a['to']].end, label=a['label'], Governor=m[a['from']], Dependent=m[a['to']]))
            for a in it['anns']:
                if a['type'] == 'class': c.add(C(begin=0, end=len(it['text']), label=a['label']))
            c.to_xmi(os.path.join(d, safe(it['id']) + '.xmi'))
    def read(d):
        import cassis
        with open(os.path.join(d, 'TypeSystem.xml'), 'rb') as h: T = cassis.load_typesystem(h)
        out = []
        for f in sorted(x for x in os.listdir(d) if x.endswith('.xmi')):
            with open(os.path.join(d, f), 'rb') as h: c = cassis.load_cas_from_xmi(h, typesystem=T)
            m = {}; an = []
            for a in c.select('custom.Span'): m[a.xmiID] = f's{len(m)}'; an.append(dict(type='span', id=m[a.xmiID], label=a.label, start=a.begin, end=a.end))
            an += [dict(type='relation', label=a.label, **{'from': m[a.Governor.xmiID], 'to': m[a.Dependent.xmiID]}) for a in c.select('custom.Relation')] + [dict(type='class', label=a.label) for a in c.select('custom.Document')]
            out.append(dict(id=f[:-4], text=c.sofa_string, anns=an))
        return out
@fmt('bio')
class Bio:
    def write(P, d): put(d, 'data.conll', '\n'.join(f"# id = {it['id']}\n" + ''.join(f'{w}\t{t}\n' for w, t in tagged(it)) for it in P['items']))
    def read(d):
        out = []
        for b in re.split(r'\n\n+', get(d, 'data.conll').strip()):
            L = b.split('\n'); r = [x.split('\t') for x in L if x and not x.startswith('# id = ')]; t, an = untag([x[0] for x in r], [x[1] for x in r]); out.append(dict(id=L[0][7:], text=t, anns=an))
        return out
@fmt('hf_tokens')
class Hf:
    def write(P, d):
        L = sorted({a['label'] for it in P['items'] for a in sp(it)}); names = ['O'] + [p + l for l in L for p in ('B-', 'I-')]; put(d, 'labels.json', json.dumps(names, ensure_ascii=False))
        put(d, 'data.jsonl', ''.join(json.dumps(dict(id=it['id'], tokens=[w for w, _ in tagged(it)], ner_tags=[names.index(t) for _, t in tagged(it)]), ensure_ascii=False) + '\n' for it in P['items']))
    def read(d): N = json.loads(get(d, 'labels.json')); return [dict(id=r['id'], text=t, anns=an) for r in map(json.loads, get(d, 'data.jsonl').splitlines()) for t, an in [untag(r['tokens'], [N[i] for i in r['ner_tags']])]]
@fmt('spacy')
class Spacy:
    def write(P, d):
        import spacy; from spacy.tokens import DocBin; n = spacy.blank('id'); b = DocBin(store_user_data=True)
        for it in P['items']: x = n.make_doc(it['text']); x.user_data['id'] = it['id']; x.ents = spacy.util.filter_spans([s for a in spans_flat(it)[0] if (s := x.char_span(a['start'], a['end'], label=a['label'], alignment_mode='expand'))]); b.add(x)
        b.to_disk(os.path.join(d, 'data.spacy'))
    def read(d): import spacy; from spacy.tokens import DocBin; return [dict(id=x.user_data['id'], text=x.text, anns=[dict(type='span', label=e.label_, start=e.start_char, end=e.end_char) for e in x.ents]) for x in DocBin(store_user_data=True).from_disk(os.path.join(d, 'data.spacy')).get_docs(spacy.blank('id').vocab)]
@fmt('bioc_json')
class BioC:
    def write(P, d): put(d, 'data.json', json.dumps(dict(source='sorot', date='', key='', infons={}, documents=[dict(id=str(it['id']), infons={}, relations=[], annotations=[], passages=[dict(offset=0, infons={}, text=it['text'], sentences=[], relations=[], annotations=[dict(id=str(i), text=it['text'][a['start']:a['end']], infons={'type': a['label']}, locations=[dict(offset=a['start'], length=a['end'] - a['start'])]) for i, a in enumerate(sp(it))])]) for it in P['items']]), ensure_ascii=False))
    def read(d): return [dict(id=x['id'], text=x['passages'][0]['text'], anns=[dict(type='span', label=a['infons']['type'], start=l['offset'], end=l['offset'] + l['length']) for a in x['passages'][0]['annotations'] for l in a['locations']]) for x in json.loads(get(d, 'data.json'))['documents']]
@fmt('label_studio')
class LabelStudio:  # their editor counts UTF-16 units, so emoji shift the numbers
    u = staticmethod(lambda t, i: len(t[:i].encode('utf-16-le')) // 2)
    def write(P, d):
        u = LabelStudio.u; out = []
        for it in P['items']:
            r = [dict(id=a.get('id', f's{i}'), type='labels', from_name='label', to_name='text', value=dict(start=u(it['text'], a['start']), end=u(it['text'], a['end']), text=it['text'][a['start']:a['end']], labels=[a['label']])) for i, a in enumerate(sp(it))] + [dict(type='relation', from_id=a['from'], to_id=a['to'], labels=[a['label']], direction='right') for a in R(it)]
            r += [dict(id=f'c{i}', type='choices', from_name='kelas', to_name='text', value=dict(choices=[a['label']])) for i, a in enumerate(it['anns']) if a['type'] == 'class'] + [dict(id=f't{i}', type='textarea', from_name=a['name'], to_name='text', value=dict(text=[a['text']])) for i, a in enumerate(it['anns']) if a['type'] == 'text']
            out.append(dict(data=dict(id=it['id'], text=it['text']), annotations=[dict(result=r)]))
        put(d, 'tasks.json', json.dumps(out, ensure_ascii=False))
    def read(d):
        out = []
        for x in json.loads(get(d, 'tasks.json')):
            t = x['data']['text']; m = {}; k = 0
            for i, c in enumerate(t): m[k] = i; k += 1 + (ord(c) > 0xffff)
            m[k] = len(t); an = []
            for r in x['annotations'][0]['result']:
                v = r.get('value'); q = r['type']
                an.append(dict(type='span', id=r['id'], label=v['labels'][0], start=m[v['start']], end=m[v['end']]) if q == 'labels' else dict(type='relation', label=r['labels'][0], **{'from': r['from_id'], 'to': r['to_id']}) if q == 'relation' else dict(type='class', label=v['choices'][0]) if q == 'choices' else dict(type='text', name=r['from_name'], text=v['text'][0]))
            out.append(dict(id=x['data']['id'], text=t, anns=an))
        return out
@fmt('doccano')
class Doccano:
    def write(P, d):
        L = []
        for it in P['items']: m = {a.get('id', id(a)): i for i, a in enumerate(sp(it), 1)}; L.append(json.dumps(dict(id=it['id'], text=it['text'], entities=[dict(id=m[a.get('id', id(a))], label=a['label'], start_offset=a['start'], end_offset=a['end']) for a in sp(it)], relations=[dict(id=i, from_id=m[a['from']], to_id=m[a['to']], type=a['label']) for i, a in enumerate(R(it), 1)], cats=[a['label'] for a in it['anns'] if a['type'] == 'class']), ensure_ascii=False))
        put(d, 'data.jsonl', '\n'.join(L) + '\n')
    def read(d): return [dict(id=x['id'], text=x['text'], anns=[dict(type='span', id=str(e['id']), label=e['label'], start=e['start_offset'], end=e['end_offset']) for e in x['entities']] + [dict(type='relation', label=r['type'], **{'from': str(r['from_id']), 'to': str(r['to_id'])}) for r in x['relations']] + [dict(type='class', label=c) for c in x['cats']]) for x in map(json.loads, get(d, 'data.jsonl').split('\n')[:-1])]
@fmt('csv_class')
class Csv:
    def write(P, d): s = io.StringIO(); w = csv.writer(s); w.writerow(['id', 'text', 'label']); [w.writerow([it['id'], it['text'], '|'.join(a['label'] for a in it['anns'] if a['type'] == 'class')]) for it in P['items']]; put(d, 'data.csv', s.getvalue())
    def read(d): return [dict(id=r['id'], text=r['text'], anns=[dict(type='class', label=l) for l in r['label'].split('|') if l]) for r in csv.DictReader(io.StringIO(get(d, 'data.csv'), newline=''))]
@fmt('squad')
class Squad:
    def write(P, d): put(d, 'data.json', json.dumps(dict(version='v2.0', data=[dict(title=str(it['id']), paragraphs=[dict(context=it['text'], qas=[dict(id=f"{it['id']}-{i}", question=a['question'], is_impossible=not a.get('evidence'), answers=[dict(text=it['text'][e['start']:e['end']], answer_start=e['start']) for e in a.get('evidence', [])]) for i, a in enumerate(it['anns']) if a['type'] == 'qa'])]) for it in P['items']]), ensure_ascii=False))
    def read(d): return [dict(id=x['title'], text=p['context'], anns=[dict(type='qa', question=q['question'], evidence=[dict(start=a['answer_start'], end=a['answer_start'] + len(a['text'])) for a in q['answers']]) for q in p['qas']]) for x in json.loads(get(d, 'data.json'))['data'] for p in x['paragraphs']]
@fmt('tmx')
class Tmx:
    X = '{http://www.w3.org/XML/1998/namespace}lang'
    def write(P, d):
        t = ET.Element('tmx', version='1.4'); ET.SubElement(t, 'header', creationtool='sorot', creationtoolversion='1', segtype='sentence', adminlang='id', srclang=P.get('from', 'id'), datatype='plaintext', **{'o-tmf': 'sorot'}); b = ET.SubElement(t, 'body')
        for it in P['items']:
            u = ET.SubElement(b, 'tu', tuid=str(it['id']))
            for l, s in [(P.get('from', 'id'), it['text'])] + [(a.get('lang', P.get('to', 'en')), a['text']) for a in it['anns'] if a['type'] == 'text']: v = ET.SubElement(u, 'tuv', {Tmx.X: l}); ET.SubElement(v, 'seg').text = s
        ET.ElementTree(t).write(os.path.join(d, 'data.tmx'), encoding='utf-8', xml_declaration=True)
    def read(d): return [dict(id=u.get('tuid'), text=v[0].find('seg').text, anns=[dict(type='text', name='terjemahan', lang=x.get(Tmx.X), text=x.find('seg').text) for x in v[1:]]) for u in ET.parse(os.path.join(d, 'data.tmx')).iter('tu') for v in [u.findall('tuv')]]

seg = lambda it: sorted((a for a in it['anns'] if a['type'] == 'segment'), key=lambda a: (a['start'], a['end'])); one = lambda s: re.sub(r'\s+', ' ', s or '').strip()
def S(s, e, who=None, text=None): r = dict(type='segment', start=round(float(s), 3), end=round(float(e), 3)); who and r.update(speaker=who); text and r.update(text=text); return r
@fmt('lhotse')
class Lhotse:
    def write(P, d):
        from lhotse import SupervisionSegment as G, SupervisionSet as Z
        Z.from_segments([G(id=f"{it['id']}-{i}", recording_id=str(it['id']), start=a['start'], duration=round(a['end'] - a['start'], 6), speaker=a.get('speaker'), text=a.get('text')) for it in P['items'] for i, a in enumerate(seg(it))]).to_file(os.path.join(d, 'supervisions.jsonl.gz'))
    def read(d):
        from lhotse import SupervisionSet as Z; o = defaultdict(list); [o[s.recording_id].append(S(s.start, s.end, s.speaker, s.text)) for s in Z.from_file(os.path.join(d, 'supervisions.jsonl.gz'))]; return [dict(id=k, anns=v) for k, v in o.items()]
@fmt('kaldi')
class Kaldi:
    def write(P, d):
        F = defaultdict(list)
        for it in P['items']:
            r = safe(it['id']); F['wav.scp'].append(f"{r} {it['media']['file']}")
            for i, a in enumerate(seg(it)): w = safe(a.get('speaker', 'tak_dikenal')); u = f'{w}-{r}-{i:04d}'; F['segments'].append(f"{u} {r} {a['start']:.3f} {a['end']:.3f}"); F['text'].append(f"{u} {one(a.get('text'))}".rstrip()); F['utt2spk'].append(f'{u} {w}')
        s2 = defaultdict(list); [s2[l.split()[1]].append(l.split()[0]) for l in F['utt2spk']]; F['spk2utt'] = [f"{k} {' '.join(sorted(v))}" for k, v in s2.items()]
        for f, l in F.items(): put(d, f, '\n'.join(sorted(l, key=lambda x: x.encode())) + '\n')
    def read(d): D = lambda f: dict((l.split(' ', 1) + [''])[:2] for l in get(d, f).splitlines()); t, w = D('text'), D('utt2spk'); o = defaultdict(list); [o[v.split()[0]].append(S(*v.split()[1:], w[u], t[u])) for u, v in D('segments').items()]; return [dict(id=k, anns=v) for k, v in o.items()]
@fmt('rttm')
class Rttm:
    def write(P, d): put(d, 'data.rttm', ''.join(f"SPEAKER {safe(it['id'])} 1 {a['start']:.3f} {a['end'] - a['start']:.3f} <NA> <NA> {safe(a.get('speaker', 'tak_dikenal'))} <NA> <NA>\n" for it in P['items'] for a in seg(it)))
    def read(d): o = defaultdict(list); [o[c[1]].append(S(c[3], float(c[3]) + float(c[4]), c[7])) for c in map(str.split, get(d, 'data.rttm').splitlines())]; return [dict(id=k, anns=v) for k, v in o.items()]
@fmt('elan')
class Elan:  # one tier cannot overlap itself, so a speaker who overlaps their own speech gets a second tier
    def write(P, d):
        import pympi
        for it in P['items']:
            e = pympi.Elan.Eaf(); e.remove_tier('default'); e.add_linked_file(it['media']['file']); end = {}
            for a in seg(it):
                w = a.get('speaker', 'tak_dikenal'); k = 0
                while end.get((w, k), -1) > a['start']: k += 1
                n = w + (f'@{k + 1}' if k else ''); (w, k) in end or e.add_tier(n, part=w); end[w, k] = a['end']; e.add_annotation(n, round(a['start'] * 1000), round(a['end'] * 1000), a.get('text', ''))
            e.to_file(os.path.join(d, safe(it['id']) + '.eaf'))
    def read(d):
        import pympi; out = []
        for f in sorted(x for x in os.listdir(d) if x.endswith('.eaf')): e = pympi.Elan.Eaf(os.path.join(d, f)); out.append(dict(id=f[:-4], anns=[S(a[0] / 1000, a[1] / 1000, e.tiers[t][2].get('PARTICIPANT'), a[2]) for t in e.get_tier_names() for a in e.get_annotation_data_for_tier(t)]))
        return out
@fmt('praat')
class Praat:
    def write(P, d):
        from praatio import textgrid as G
        for it in P['items']:
            T = G.Textgrid(); by = defaultdict(list); D = it['media']['duration']; [by[a.get('speaker', 'tak_dikenal')].append(a) for a in seg(it)]
            for w, l in by.items():
                k = 0
                while l:
                    row, rest, end = [], [], 0
                    for a in l:
                        if a['start'] >= end: row.append((a['start'], a['end'], a.get('text') or '-')); end = a['end']
                        else: rest.append(a)
                    k += 1; T.addTier(G.IntervalTier(w + (f'@{k}' if k > 1 else ''), row, 0, D)); l = rest
            T.save(os.path.join(d, safe(it['id']) + '.TextGrid'), format='long_textgrid', includeBlankSpaces=True)
    def read(d):
        from praatio import textgrid as G; out = []
        for f in sorted(os.listdir(d)): T = G.openTextgrid(os.path.join(d, f), includeEmptyIntervals=False); out.append(dict(id=f[:-9], anns=[S(e.start, e.end, n.split('@')[0], None if e.label == '-' else e.label) for n in T.tierNames for e in T.getTier(n).entries]))
        return out
clock = lambda s, c='.': f'{int(s // 3600):02d}:{int(s % 3600 // 60):02d}:{int(s % 60):02d}{c}{round(s % 1 * 1000) % 1000:03d}'
back = lambda t: sum(float(x.replace(',', '.')) * 60 ** i for i, x in enumerate(reversed(t.split(':'))))
@fmt('webvtt')
class Vtt:
    def write(P, d):
        from html import escape
        for it in P['items']: put(d, safe(it['id']) + '.vtt', 'WEBVTT\n\n' + '\n'.join(f"{clock(a['start'])} --> {clock(a['end'])}\n<v {escape(a['speaker'], False)}>{escape(one(a.get('text')) or '-', False)}\n" if a.get('speaker') else f"{clock(a['start'])} --> {clock(a['end'])}\n{escape(one(a.get('text')) or '-', False)}\n" for a in seg(it)))
    def read(d):
        import webvtt; from html import unescape as U; return [dict(id=f[:-4], anns=[S(back(c.start), back(c.end), U(c.voice) if c.voice else None, None if U(c.text) == '-' else U(c.text)) for c in webvtt.read(os.path.join(d, f))]) for f in sorted(os.listdir(d))]
@fmt('srt')
class Srt:
    def write(P, d): [put(d, safe(it['id']) + '.srt', '\n'.join(f"{i}\n{clock(a['start'], ',')} --> {clock(a['end'], ',')}\n{one(a.get('text')) or '-'}\n" for i, a in enumerate(seg(it), 1))) for it in P['items']]
    def read(d): return [dict(id=f[:-4], anns=[S(*map(back, L[1].split(' --> ')), None, None if L[2] == '-' else L[2]) for b in get(d, f).strip().split('\n\n') for L in [b.split('\n')]]) for f in sorted(os.listdir(d))]

mark = lambda it: sorted((a for a in it['anns'] if a['type'] in ('event', 'segment')), key=lambda a: a.get('at', a.get('start')))
@fmt('wfdb')
class Wfdb:  # the label sits in the free note; the one-letter code stays "other" because project labels are not heartbeat codes
    def write(P, d):
        import wfdb, numpy as np
        for it in P['items']: e = [a for a in mark(it) if a['type'] == 'event']; fs = it['signal']['fs']; wfdb.wrann(safe(it['id']), 'atr', np.array([round(a['at'] * fs) for a in e]), symbol=['"'] * len(e), aux_note=[a['label'] for a in e], fs=fs, write_dir=d)
    def read(d): import wfdb; return [dict(id=f[:-4], anns=[dict(type='event', at=int(s) / r.fs, label=n) for s, n in zip(r.sample, r.aux_note)]) for f in sorted(os.listdir(d)) if f.endswith('.atr') for r in [wfdb.rdann(os.path.join(d, f[:-4]), 'atr')]]
@fmt('edf')
class Edf:
    def write(P, d):
        import pyedflib, numpy as np
        for it in P['items']:
            g = it['signal']; x = np.asarray(g['data'], float); w = pyedflib.EdfWriter(os.path.join(d, safe(it['id']) + '.edf'), 1, file_type=pyedflib.FILETYPE_EDFPLUS); m = max(1e-3, float(np.abs(x).max())); w.setSignalHeader(0, dict(label=g.get('name', 'sinyal'), dimension=g.get('unit', 'mV'), sample_frequency=g['fs'], physical_max=round(m, 4) + 1, physical_min=-round(m, 4) - 1, digital_max=32767, digital_min=-32768, transducer='', prefilter='')); w.writeSamples([x])
            for a in mark(it): w.writeAnnotation(a.get('at', a.get('start')), a['end'] - a['start'] if a['type'] == 'segment' else -1, a['label'], str_format='utf_8')
            w.close()
    def read(d):
        import pyedflib; out = []
        for f in sorted(os.listdir(d)):
            r = pyedflib.EdfReader(os.path.join(d, f)); t, n, l = r.readAnnotations(); r.close()
            fix = lambda s: s.encode('latin-1', 'ignore').decode('utf-8') if any(0x80 <= ord(c) < 0x100 for c in s) else s
            out.append(dict(id=f[:-4], anns=[dict(type='segment', start=float(a), end=float(a + b), label=fix(str(c))) if b > 0 else dict(type='event', at=float(a), label=fix(str(c))) for a, b, c in zip(t, n, l)]))
        return out
@fmt('bids_events')
class Bids:
    def write(P, d): [put(d, f"sub-{safe(it['id'])}_events.tsv", 'onset\tduration\ttrial_type\n' + ''.join(f"{a.get('at', a.get('start'))}\t{a['end'] - a['start'] if a['type'] == 'segment' else 0}\t{a['label']}\n" for a in mark(it))) for it in P['items']]
    def read(d): return [dict(id=f[4:-11], anns=[dict(type='segment', start=float(o), end=float(o) + float(u), label=l) if float(u) else dict(type='event', at=float(o), label=l) for o, u, l in (x.split('\t') for x in get(d, f).splitlines()[1:])]) for f in sorted(os.listdir(d))]
# scans: a label volume [x, y, z] of whole numbers, 0 is background, plus the affine that says where it sits in the body
@fmt('nifti')
class Nifti:
    def write(P, d):
        import nibabel as nb, numpy as np; put(d, 'labels.json', json.dumps(P['labels'], ensure_ascii=False)); [nb.save(nb.Nifti1Image(it['voxels'].astype(np.uint8), np.array(it['affine'], float)), os.path.join(d, safe(it['id']) + '.nii.gz')) for it in P['items']]
    def read(d): import nibabel as nb, numpy as np; return [dict(id=f[:-7], voxels=np.asarray(v.dataobj).astype(np.uint8), affine=v.affine, anns=[]) for f in sorted(os.listdir(d)) if f.endswith('.nii.gz') for v in [nb.load(os.path.join(d, f))]]
@fmt('nnunet')
class NnUnet:
    def write(P, d):
        import nibabel as nb, numpy as np; os.makedirs(d + '/labelsTr'); os.makedirs(d + '/imagesTr')
        for it in P['items']: A = np.array(it['affine'], float); nb.save(nb.Nifti1Image(it['voxels'].astype(np.uint8), A), f"{d}/labelsTr/{safe(it['id'])}.nii.gz"); nb.save(nb.Nifti1Image(it['scan'].astype(np.int16), A), f"{d}/imagesTr/{safe(it['id'])}_0000.nii.gz")
        put(d, 'dataset.json', json.dumps(dict(channel_names={'0': P.get('modality', 'CT')}, labels={'background': 0, **{l: i for i, l in enumerate(P['labels'], 1)}}, numTraining=len(P['items']), file_ending='.nii.gz'), ensure_ascii=False))
    def read(d): import nibabel as nb, numpy as np; return [dict(id=f[:-7], voxels=np.asarray(v.dataobj).astype(np.uint8), affine=v.affine, anns=[]) for f in sorted(os.listdir(d + '/labelsTr')) for v in [nb.load(f'{d}/labelsTr/{f}')]]
@fmt('dicom_seg')
class DicomSeg:  # needs the original DICOM slices: patient, study and position are taken from them, never made up
    def write(P, d):
        import highdicom as hd, numpy as np; from highdicom.sr.coding import CodedConcept as CC
        for it in P['items']:
            if not it.get('slices'): raise ValueError('DICOM SEG butuh irisan DICOM aslinya.')
            v = np.transpose(it['voxels'], (2, 1, 0)); used = [i for i in range(1, len(P['labels']) + 1) if (v == i).any()]
            if not used: raise ValueError('Belum ada area yang ditandai.')
            desc = [hd.seg.SegmentDescription(segment_number=k, segment_label=P['labels'][i - 1], segmented_property_category=CC('85756007', 'SCT', 'Tissue'), segmented_property_type=CC('85756007', 'SCT', 'Tissue'), algorithm_type=hd.seg.SegmentAlgorithmTypeValues.MANUAL) for k, i in enumerate(used, 1)]
            hd.seg.Segmentation(source_images=it['slices'], pixel_array=np.stack([v == i for i in used], -1).astype(np.uint8), segmentation_type='BINARY', segment_descriptions=desc, series_instance_uid=hd.UID(), series_number=99, sop_instance_uid=hd.UID(), instance_number=1, manufacturer='Sorot', manufacturer_model_name='Sorot', software_versions='1', device_serial_number='0', omit_empty_frames=False).save_as(os.path.join(d, safe(it['id']) + '.dcm'))
    def read(d):
        import highdicom as hd, numpy as np; out = []
        for f in sorted(os.listdir(d)):
            s = hd.seg.segread(os.path.join(d, f)); g = s.get_volume(combine_segments=False); a = g.array; a = a[::-1] if (g.affine[:3, 0] @ np.cross(g.affine[:3, 2], g.affine[:3, 1])) < 0 else a; v = np.zeros(a.shape[:3], np.uint8)
            for k in range(a.shape[-1]): v[a[..., k] > 0] = k + 1
            out.append(dict(id=f[:-4], voxels=np.transpose(v, (2, 1, 0)), labels=[s.get_segment_description(k + 1).segment_label for k in range(a.shape[-1])], anns=[]))
        return out

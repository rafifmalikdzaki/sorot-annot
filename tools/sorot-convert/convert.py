"""python convert.py formats | check project.json FORMAT | export project.json FORMAT OUT [--media DIR] | import DIR OUT.json [--format F]"""
import argparse, json, os, sys
os.environ.setdefault('TF_CPP_MIN_LOG_LEVEL', '3')
def main():
    p = argparse.ArgumentParser(description=__doc__); s = p.add_subparsers(dest='do', required=True); s.add_parser('formats')
    for n in ('check', 'export'):
        q = s.add_parser(n); q.add_argument('project'); q.add_argument('format')
        if n == 'export': q.add_argument('out'); q.add_argument('--media', default='.')
    q = s.add_parser('import'); q.add_argument('dir'); q.add_argument('out'); q.add_argument('--format'); a = p.parse_args(); import others as O
    if a.do == 'formats' or getattr(a, 'format', None) not in O.HOLDS: import images as I
    if a.do == 'formats':
        for k, v in {**I.HOLDS, **O.HOLDS}.items(): print(f'{k:28}{v}')
        return
    if a.do == 'import':
        if a.format in O.HOLDS: r = {'items': O.read(a.format, a.dir), 'format': a.format}
        else: r = I.load(a.dir, a.format)
        with open(a.out, 'w', encoding='utf-8') as f: json.dump(r, f, ensure_ascii=False, indent=1, default=lambda x: x.item() if hasattr(x, 'item') else x.tolist())
        return print(f"{len(r['items'])} sampel dari {r['format']}")
    with open(a.project, encoding='utf-8') as f: P = json.load(f)
    M = O if a.format in O.HOLDS else I; n = M.plan(P, a.format)
    for k, v in n.items(): print(f'{v} {k}')
    if not n: print('Tidak ada yang hilang atau berubah.')
    if a.do == 'export': (O.write(P, a.format, a.out) if M is O else I.export(P, a.format, a.out, a.media)); print('Selesai:', a.out)
if __name__ == '__main__':
    try: main()
    except ValueError as e: sys.exit(str(e))

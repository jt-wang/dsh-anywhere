"""Check the long-title regression's layout trace without probes in production.

From nsh-app: "$NSH" test src/dodo.test.tsx --filter 'long Dodo title at' --trace 2>&1 |
  python3 -I scripts/check-dodo-header-bounds.py
"""
import re
import sys

frames, parents, ids, kinds = {}, {}, {}, {}
checked = 0
measured = False
for line in sys.stdin:
    if line.startswith('✓ '):
        frames, parents, ids, kinds = {}, {}, {}, {}
        measured = False
    if m := re.search(r'Create \{ id: (\d+), kind: (\w+)', line):
        kinds[m[1]] = m[2]
    elif m := re.search(r'Insert \{ parent: (\d+), child: (\d+)', line):
        parents[m[2]] = m[1]
    elif m := re.search(r'Frame \{ id: (\d+), x: ([\d.-]+), y: ([\d.-]+), w: ([\d.-]+), h: ([\d.-]+)', line):
        frames[m[1]] = tuple(map(float, m.groups()[1:]))
    elif m := re.search(r'ViewProps \{ id: (\d+).*test_id: Some\("([^"]+)"', line):
        ids[m[2]] = m[1]
    if line.startswith('── press(id:activity)') and not measured:
        def root(test_id):
            node = ids[test_id]
            while kinds[node] != 'HeaderItem':
                node = parents[node]
            return frames[node]

        title, right = root('dodo-header'), root('chat-more')
        width = max(frame[2] for node, frame in frames.items() if kinds[node] == 'Screen')
        # The native back button and outside gutters need space too.
        assert title[2] + right[2] + 72 <= width + 1, (width, title, right)
        header = frames[ids['dodo-header']]
        if 'dodo-header-name' in ids:
            name = frames[ids['dodo-header-name']]
            assert 0 <= name[2] < 200, (width, name)
        for test_id in ('dodo-header-label', 'dodo-header-chevron'):
            node = ids[test_id]
            x, _, w, _ = frames[node]
            assert w > 0, (test_id, frames[node])
            while parents[node] != ids['dodo-header']:
                node = parents[node]
                x += frames[node][0]
            assert 0 <= x < x + w <= header[2] + 1, (test_id, width, x, w, header)
        print(f'{width:g} pt: title {title[2]:g}, right buttons {right[2]:g}; no overlap')
        checked += 1
        # Only the first press measures the closed header in each app.
        measured = True
if checked != 3:
    sys.exit(f'Expected three measured widths; got {checked}')

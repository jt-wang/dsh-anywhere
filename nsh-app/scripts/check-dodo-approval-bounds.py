"""Check the Android approval regression's NSH layout trace, without adding probes to the app.

From nsh-app: "$NSH" test src/dodo.test.tsx --filter 'Android: scroll' --trace 2>&1 |
  python3 scripts/check-dodo-approval-bounds.py
"""
import re
import sys

frames, parents, ids, content_heights = {}, {}, {}, {}
at_end = False
for line in sys.stdin:
    if '── scroll(id:thread, 2000pt)' in line:
        at_end = True
    if '── press(id:allow)' in line:
        break  # The following mount batch removes the answered approval.
    if m := re.search(r'Insert \{ parent: (\d+), child: (\d+)', line):
        parents[m[2]] = m[1]
    elif m := re.search(r'Frame \{ id: (\d+), x: [\d.-]+, y: ([\d.-]+), w: [\d.-]+, h: ([\d.-]+)', line):
        frames[m[1]] = (float(m[2]), float(m[3]))
    elif m := re.search(r'ViewProps \{ id: (\d+).*test_id: Some\("([^"]+)"', line):
        ids[m[2]] = m[1]
    elif m := re.search(r'ScrollContent \{ id: (\d+), size: Size \{ width: [\d.]+pt, height: ([\d.]+)pt', line):
        content_heights[m[1]] = float(m[2])
else:
    sys.exit('Missing Allow press in NSH trace')
assert at_end, 'Approval must be measured after scrolling to the end'

thread = ids['thread']
offset = max(0, content_heights[thread] - frames[thread][1])


def bounds(test_id):
    node = ids[test_id]
    y, height = frames[node]
    while node in parents:
        node = parents[node]
        y += frames.get(node, (0, 0))[0]
        if node == thread:
            y -= offset
    return y, y + height


top, bottom = bounds('thread')
composer, _ = bounds('composer')
for button in ('reject', 'allow'):
    y, end = bounds(button)
    assert top <= y < end <= bottom <= composer, (button, y, end, top, bottom, composer)
    print(f'{button}: {y:g}–{end:g} pt; list: {top:g}–{bottom:g}; composer input starts at {composer:g}')
# Drain the trace so the producer exits normally in a pipefail shell.
for _ in sys.stdin:
    pass

"""Bake the stock circuits' tree belts from layout and relief data, offline.

Each little-endian record holds x, ground elevation, z, height and a crown code.
Codes 0 and 1 select the two foreground species, 2 and 3 their middle-distance
counterparts. Larger values give the width in metres of a forest strip.
"""
from collections import defaultdict
from json import loads
from math import atan2, ceil, cos, floor, hypot, pi, sin
from pathlib import Path
from random import Random
from struct import pack, unpack_from

ASSETS = Path(__file__).resolve().parents[1] / 'public/assets/circuits'
# Seed, maximum road half-width including runoff and a margin, mature height.
VENUES = {'red-bull-ring': (501, 30, 19), 'albert-park': (772, 23, 15), 'buddh': (903, 35, 12)}


def perimeter(points):
    """Convex outer envelope for tree lines that don't fold into hairpins."""
    def half(ordered):
        chain = []
        for p in ordered:
            while len(chain) > 1:
                a, b = chain[-2:]
                if (b[0]-a[0])*(p[1]-a[1]) > (b[1]-a[1])*(p[0]-a[0]):
                    break
                chain.pop()
            chain.append(p)
        return chain[:-1]
    ordered = sorted(points)
    return half(ordered) + half(reversed(ordered))


def outer_line(hull, distance, spacing):
    # Join parallel sections by circular arcs instead of stretching the crowns.
    for i, (x, z) in enumerate(hull):
        a, b = hull[i-1]
        c, d = hull[(i+1) % len(hull)]
        angle = atan2(a-x, z-b)
        turn = (atan2(x-c, d-z) - angle) % (2*pi)
        count = ceil(distance*turn / spacing)
        for j in range(count):
            yield x, z, angle + j*turn/count
        count = ceil(hypot(x-c, z-d) / spacing)
        for j in range(count):
            yield x + (c-x)*j/count, z + (d-z)*j/count, angle + turn


def bake(name, layout):
    seed, margin, mature = VENUES[name]
    rng = Random(seed)
    uniform = rng.uniform
    road = [(x, z) for x, _, z in layout['road']]
    shore = layout['lake']
    relief = (ASSETS / f'{name}-relief.bin').read_bytes()
    heights = unpack_from(f'<{461**2}h', relief)
    ox, oz, end_x, end_z = layout['bounds']
    reserved = defaultdict(list)
    trees = []
    # Road and pit survey points are about six metres apart. The extra
    # clearance also covers the curve between successive sample positions.
    for key, radius in [('road', margin), ('pit', 26)]:
        for x, _, z in layout[key]:
            reserved[x//64, z//64].append((x, z, radius))

    def elevation(x, z):
        # Same triangle diagonal and height units as buildSpaTerrain.
        u, v = (x-ox)/12, (z-oz)/12
        at = floor(v)*461 + floor(u)
        a, b, c, d = (heights[at+k] for k in (0, 1, 461, 462))
        u, v = u % 1, v % 1
        return .025 * (a+(b-a)*u+(c-a)*v if u+v <= 1 else d+(b-d)*(1-v)+(c-d)*(1-u))

    def plant(x, z, height, code):
        width = code if code > 3 else height * 1.20
        radius = width/2
        if not (ox+radius < x < end_x-radius and oz+radius < z < end_z-radius):
            return
        cx, cz = floor(x/64), floor(z/64)
        for ix in range(cx-1, cx+2):
            for iz in range(cz-1, cz+2):
                for px, pz, gap in reserved.get((ix, iz), ()):
                    if (x-px)**2 + (z-pz)**2 < (radius+gap)**2:
                        return
        if shore:
            inside = False
            for j, (a, b) in enumerate(shore):
                c, d = shore[j-1]
                if (b > z) != (d > z) and x < a+(z-b)*(c-a)/(d-b):
                    inside = not inside
                if abs(a-x) < radius+5 and abs(b-z) < radius+5:
                    return
            if inside:
                return
        y = elevation(x, z)
        if code > 3:
            # A slope needs extra buried roots, not a taller stretched tree.
            low = min(elevation(x+radius*cos(k*pi/4), z+radius*sin(k*pi/4)) for k in range(8))
            sink = min(height*.32, max(0, y-low))
            y -= sink
            height += sink  # the renderer takes a narrower crop at this scale
        trees.append((x, y-.38, z, height, code))
        # Allow interlocking canopies, but avoid doubles where belts meet.
        reserved[cx, cz].append((x, z, width*.14))

    # Coherent, irregularly spaced groves. Breaks in one belt reveal the next.
    belts = [(7, 2), (34, 2), (86, 5), (150, 6)]
    if name == 'red-bull-ring':
        # Fill the higher slopes between the circuit and the outer ridges.
        belts.extend([(213, 7), (335, 8)])
    for layer, (extra, stride) in enumerate(belts):
        for side in (-1, 1):
            for i in range(0, len(road), stride):
                x, z = road[i]
                a, b = road[i-3]
                c, d = road[(i+3) % len(road)]
                heading = atan2(d-b, c-a) + side*pi/2
                phase = i*.074 + seed + side*2 + layer*1.8
                grove = sin(phase) + .48*sin(phase*2.4)
                if grove < [-.35, -.86, -.60, -.72, -.85, -.56][layer]:
                    continue
                # Keep the start/finish approach open to the stands and skyline.
                if layer == 0 and (i < 33 or i > len(road)-58):
                    continue
                offset = margin + extra + 6 + (5+7*layer)*sin(phase*.58) + uniform(-3, 4)
                along = uniform(-3, 3)
                x += offset*cos(heading) - along*sin(heading)
                z += offset*sin(heading) + along*cos(heading)
                height = mature * (uniform(.45, .91) if layer == 0 else uniform(.75, 1.18) + min(layer, 3)*.06)
                if layer < 2:
                    # Real individual roots at both depths give independent
                    # parallax around bends instead of a rotating wall of trees.
                    code = 2*layer + int(rng.random() + .22*sin(phase*1.2) > .55)
                else:
                    code = min(3.9*height, stride*uniform(6.7, 8.1))
                plant(x, z, height, code)

    hull = perimeter(road)
    for layer, (depth, spacing) in enumerate([(280, 37), (620, 44), (1080, 50)]):
        for i, (x, z, angle) in enumerate(outer_line(hull, depth, spacing)):
            phase = i*.36 + seed + layer*1.9
            if sin(phase*.53) < -.88 and layer != 2:
                continue
            reach = depth + 27*sin(phase) + uniform(-9, 9)
            height = mature * (uniform(.80, 1.26) + .12*sin(phase) + layer*.09)
            plant(x+cos(angle)*reach, z+sin(angle)*reach, height, min(height*3.9, spacing*uniform(1.06, 1.28)))

    # Never exceed the original placement file's per-circuit instance budget.
    budget = (ASSETS / f'{name}-woodland.bin').stat().st_size // 20
    if len(trees) > budget:
        trees = rng.sample(trees, budget)
    (ASSETS / f'{name}-groves.bin').write_bytes(b''.join(pack('<5f', *tree) for tree in trees))
    print(name, len(trees), 'placements')


if __name__ == '__main__':
    for venue, data in loads((ASSETS / 'layouts.json').read_text()).items():
        bake(venue, data)

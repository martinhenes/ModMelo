#!/usr/bin/env python3
"""Dev helper: add (or remove) fake play statistics in the native app's state.json.

  python3 scripts/dev/fake-stats.py add      # back up state.json, add fake songs and plays
  python3 scripts/dev/fake-stats.py remove   # take out only the fake ones (keys "fake:…")

Real statistics are left alone. Reload the app window (Cmd+R) right after either command:
the app keeps its state in memory and writes it back on the next change.
"""
import json, os, random, shutil, sys, time

DIR = os.environ.get('MODMELO_USER_DIR') or os.path.expanduser('~/Library/Application Support/ModMelo')
STATE = os.path.join(DIR, 'state.json')
BACKUP = os.path.join(DIR, 'state.before-fake-stats.json')

SONGS = [  # (title, artist, type, archive or None, file name)
    ('Test – Space Debris', 'Captain', 'module', 'modland', 'space_debris.mod'),
    ('Test – Elysium', 'Jester', 'module', 'modarchive', 'elysium.mod'),
    ('Test – Commando', 'Rob Hubbard', 'chip', 'hvsc', 'Commando.sid'),
    ('Test – Last Ninja 2', 'Matt Gray', 'chip', 'hvsc', 'Last_Ninja_2.sid'),
    ('Test – Turrican 2 Remix', 'Fluke73', 'remote', 'amigaremix', 'turrican2.mp3'),
    ('Test – Shadow of the Beast', 'Remixer', 'remote', 'kwed', 'beast.mp3'),
    ('Test – Unreal Superhero 3', 'Purple Motion', 'module', 'modland', 'unreal3.xm'),
    ('Test – Aces High', 'Unknown', 'chip', 'modland', 'aces_high.ahx'),
    ('Test – Desert Dream', 'Jugi', 'module', 'aminet', 'desert.s3m'),
    ('Test – Local MP3', 'Me', 'local', None, 'my_song.mp3'),
    ('Test – Local FLAC', 'Me', 'local', None, 'my_take.flac'),
    ('Test – Radio stream', '', 'stream', None, 'stream.mp3'),
]

def load():
    with open(STATE) as f:
        return json.load(f)

def save(s):
    tmp = STATE + '.tmp'
    with open(tmp, 'w') as f:
        json.dump(s, f)
    os.replace(tmp, STATE)

def strip(s):
    s['stats'] = {k: v for k, v in (s.get('stats') or {}).items() if not k.startswith('fake:')}
    s['playLog'] = [x for x in (s.get('playLog') or []) if not str(x[1]).startswith('fake:')]
    return s

def add():
    shutil.copy2(STATE, BACKUP)
    s = strip(load())
    rnd = random.Random(42)
    now = time.time() * 1000
    stats = s['stats']
    keys = []
    for i, (title, artist, typ, arc, name) in enumerate(SONGS):
        key = f'fake:{i:02d}'
        t = {'type': 'local' if typ == 'remote' else typ, 'title': title, 'artist': artist, 'fileName': name}
        if typ == 'stream':
            t['src'] = 'https://example.invalid/stream.mp3'
        else:
            t['path'] = f'/nonexistent/fake-stats/{name}'
        if arc:
            t['arc'] = arc
        stats[key] = {'n': 0, 'first': now, 't': t}
        keys.append(key)
    weights = [1 / (i + 1) ** 0.9 for i in range(len(keys))]  # a few favourites, a long tail
    log = []
    for _ in range(700):
        age_days = (rnd.random() ** 2.0) * 90  # more plays recently
        at = now - age_days * 864e5
        # evenings more than nights
        lt = time.localtime(at / 1000)
        if lt.tm_hour < 8 and rnd.random() < 0.7:
            at -= rnd.uniform(9, 13) * 36e5
        if at > now:
            at = now - rnd.uniform(0, 36e5)
        key = rnd.choices(keys, weights)[0]
        log.append([int(at), key])
    for at, key in log:
        e = stats[key]
        e['n'] += 1
        e['last'] = max(e.get('last') or 0, at)
        e['first'] = min(e['first'], at)
    s['playLog'] = sorted((s.get('playLog') or []) + log, key=lambda x: x[0])
    save(s)
    print(f'added {len(keys)} fake songs, {len(log)} plays; backup: {BACKUP}')

def remove():
    s = strip(load())
    save(s)
    print(f"removed the fake data; {len(s['stats'])} real songs, {len(s['playLog'])} real plays left")

if __name__ == '__main__':
    {'add': add, 'remove': remove}[sys.argv[1] if len(sys.argv) > 1 else 'add']()

"""
Neural instrument detection, trained on 4-channel MODs (ground truth from prep.mjs, input from features.mjs).

The task is close to speaker diarization: which instrument sounds when, how many there are unknown, numbers
instead of names. The model sees the whole song at once and answers, every 46 ms, for each of SLOTS outputs
whether it sounds; one instrument should keep one slot. It is trained permutation-invariant: every instrument
is matched to the slot that fits it best (Hungarian method), slots left over learn to stay silent.

  python nn.py pack <list> <out.pt>                 # modules → one file of inputs and targets
  python nn.py train <train.pt> <val.pt> <model.pt> [--steps N]
  python nn.py predict <model.pt> <list>            # writes pred.u8 per module (frames × SLOTS, 0..100)

Run with the venv that has torch, numpy and scipy (see README.md).
"""
import argparse
import base64
import hashlib
import json
import math
import os
import random
import sys
import time

import numpy as np
import torch
import torch.nn as nn
import torch.nn.functional as F
from scipy.optimize import linear_sum_assignment

CACHE = os.environ.get('INST_CACHE', os.path.expanduser('~/.cache/modmelo-instruments'))
BANDS = 96
FEAT = 2 * BANDS
SLOTS = 32
POOL = 4  # frames (11.6 ms) per token (46.4 ms)
LOG_LO, LOG_SPAN = -4.0, 4.5  # as in features.mjs


def case_dir(path):
    with open(path, 'rb') as f:
        return os.path.join(CACHE, hashlib.md5(f.read()).hexdigest()[:10])


def read_list(p):
    t = open(p).read().strip()
    return json.loads(t) if t.startswith('[') else [x for x in t.split('\n') if x]


def load_case(path):
    d = case_dir(path)
    gt = json.load(open(os.path.join(d, 'gt.json')))
    T = gt['frames']
    feat = np.fromfile(os.path.join(d, 'feat.u8'), np.uint8).reshape(-1, FEAT)
    if len(feat) < T:
        feat = np.concatenate([feat, np.zeros((T - len(feat), FEAT), np.uint8)])
    acts = [np.frombuffer(base64.b64decode(i['act']), np.uint8)[:T] for i in gt['inst']]
    Y = np.stack(acts) if acts else np.zeros((0, T), np.uint8)
    return feat[:T], Y


def pool_targets(Y):
    """Targets per token: sounding in at least half of its frames."""
    I, T = Y.shape
    Tp = T // POOL
    return (Y[:, : Tp * POOL].reshape(I, Tp, POOL).mean(-1) >= 0.5).astype(np.uint8)


# ---------------------------------------------------------------------------
# Model
# ---------------------------------------------------------------------------
class Block(nn.Module):
    """Self-attention over the whole song, a local convolution in time, feed-forward (pre-norm). No absolute
    positions: what matters is what sounds alike, and what is next to what."""

    def __init__(self, d, heads, conv=9, drop=0.1):
        super().__init__()
        self.n1 = nn.LayerNorm(d)
        self.att = nn.MultiheadAttention(d, heads, dropout=drop, batch_first=True)
        self.n2 = nn.LayerNorm(d)
        self.dw = nn.Conv1d(d, d, conv, padding=conv // 2, groups=d)
        self.pw = nn.Linear(d, d)
        self.n3 = nn.LayerNorm(d)
        self.ff = nn.Sequential(nn.Linear(d, 4 * d), nn.GELU(), nn.Dropout(drop), nn.Linear(4 * d, d))
        self.drop = nn.Dropout(drop)

    def forward(self, x, pad=None):
        h = self.n1(x)
        x = x + self.drop(self.att(h, h, h, key_padding_mask=pad, need_weights=False)[0])
        h = self.n2(x).transpose(1, 2)
        x = x + self.drop(self.pw(F.gelu(self.dw(h)).transpose(1, 2)))
        return x + self.drop(self.ff(self.n3(x)))


class Net(nn.Module):
    """eda=False: SLOTS fixed outputs. eda=True (EEND-EDA): every token gets an embedding; an LSTM
    encoder-decoder reads the song's embeddings and gives one attractor per instrument (and whether it
    exists); an instrument sounds where the token's embedding points the way of its attractor."""

    def __init__(self, d=256, layers=6, heads=4, eda=False):
        super().__init__()
        self.eda = eda
        self.front = nn.Sequential(
            nn.Conv2d(2, 32, 3, padding=1), nn.GELU(),
            nn.Conv2d(32, 32, 3, stride=2, padding=1), nn.GELU(),  # bands 48, time /2
            nn.Conv2d(32, 64, 3, padding=1), nn.GELU(),
            nn.Conv2d(64, 64, 3, stride=2, padding=1), nn.GELU(),  # bands 24, time /4
        )
        self.proj = nn.Linear(64 * (BANDS // 4), d)
        self.blocks = nn.ModuleList([Block(d, heads) for _ in range(layers)])
        self.norm = nn.LayerNorm(d)
        self.out = nn.Linear(d, SLOTS)
        if eda:
            self.att_enc = nn.LSTM(d, d, batch_first=True)
            self.att_dec = nn.LSTM(d, d, batch_first=True)
            self.exist = nn.Linear(d, 1)

    def attractors(self, h, mask, n):
        """n attractors (B × n × d) and their existence logits (B × n) from the embeddings h (B × T × d) of the
        valid tokens, read in random order (the order of the song should not matter)."""
        B, T, d = h.shape
        idx = torch.stack([torch.randperm(T, device=h.device) for _ in range(B)])
        hs = torch.gather(h, 1, idx[:, :, None].expand(-1, -1, d))
        ms = torch.gather(mask, 1, idx)
        hs = hs * ms[:, :, None]
        _, (hn, cn) = self.att_enc(hs)
        a, _ = self.att_dec(torch.zeros(B, n, d, device=h.device), (hn, cn))
        return a, self.exist(a)[:, :, 0]

    def forward(self, x, pad=None):
        """x: B × frames × FEAT (log10 of the band values); returns B × frames/POOL × SLOTS logits."""
        B, T, _ = x.shape
        h = self.front(x.view(B, T, 2, BANDS).permute(0, 2, 3, 1))  # B × 64 × 24 × T/4
        h = self.proj(h.permute(0, 3, 1, 2).reshape(B, h.shape[3], -1))
        for b in self.blocks:
            h = b(h, pad)
        h = self.norm(h)
        return h if self.eda else self.out(h)


def to_input(q):
    """uint8 features → log10 values, roughly centred."""
    return q.float() / 255.0 * LOG_SPAN + LOG_LO + 2.0


# ---------------------------------------------------------------------------
# Permutation-invariant loss
# ---------------------------------------------------------------------------
def pit_targets(logits, Ys, mask):
    """For each song: the slot of every instrument (Hungarian on BCE), targets B × T' × SLOTS."""
    B, Tp, S = logits.shape
    lp = F.logsigmoid(logits).detach().cpu().numpy()
    ln = F.logsigmoid(-logits).detach().cpu().numpy()
    m = mask.cpu().numpy()
    tgt = np.zeros((B, Tp, S), np.float32)
    for b in range(B):
        Y = Ys[b][:, :Tp].astype(np.float32) * m[b][None, :]
        if not len(Y):
            continue
        # cost of instrument i in slot s, relative to leaving the slot silent
        cost = -(Y @ lp[b] + (1 - Y) @ ln[b]) + (np.ones_like(Y) @ ln[b])
        rows, cols = linear_sum_assignment(cost)
        for i, s in zip(rows, cols):
            tgt[b, :, s] = Y[i]
    return torch.from_numpy(tgt).to(logits.device)


def eda_loss(net, h, Ys, mask):
    """Per song: as many attractors as it has instruments (one more to learn that it ends), activities
    matched to the instruments by the Hungarian method."""
    total = 0
    B, Tp, d = h.shape
    for b in range(B):
        Y = Ys[b][:, :Tp]
        Y = Y[Y.sum(1) > 0] if len(Y) else Y
        n = len(Y)
        a, ex = net.attractors(h[b : b + 1], mask[b : b + 1], n + 1)
        e_t = torch.zeros(n + 1, device=h.device)
        e_t[:n] = 1
        loss_e = F.binary_cross_entropy_with_logits(ex[0], e_t)
        if n:
            logit = h[b] @ a[0, :n].T  # Tp × n
            m = mask[b][:, None]
            Yt = torch.from_numpy(Y.T.astype(np.float32)).to(h.device)  # Tp × n
            lp = F.logsigmoid(logit).detach().cpu().numpy()
            ln = F.logsigmoid(-logit).detach().cpu().numpy()
            mm = mask[b].cpu().numpy()[:, None]
            Yn = Y.T.astype(np.float32)
            cost = -((Yn * mm).T @ lp + ((1 - Yn) * mm).T @ ln)  # instrument × output
            r, c = linear_sum_assignment(cost)
            perm = np.zeros(n, int)
            perm[c] = r
            loss_a = (F.binary_cross_entropy_with_logits(logit, Yt[:, perm], reduction='none') * m).sum() / (m.sum() * n)
        else:
            loss_a = 0
        total = total + loss_a + 0.1 * loss_e
    return total / B


# ---------------------------------------------------------------------------
# Data
# ---------------------------------------------------------------------------
def pack(args):
    feats, ys, names = [], [], []
    for p in read_list(args.list):
        try:
            f, Y = load_case(p)
        except FileNotFoundError:
            continue
        if Y.shape[0] > SLOTS:  # keep the instruments that sound longest
            Y = Y[np.argsort(-Y.sum(1))[:SLOTS]]
        feats.append(torch.from_numpy(f.copy()))
        ys.append(Y)
        names.append(p)
    torch.save({'feats': feats, 'ys': ys, 'names': names}, args.out)
    print(f'{len(feats)} modules, {sum(len(f) for f in feats) / 86.13 / 3600:.1f} h of audio → {args.out}')


def batch(data, B, L, rng, augment=True):
    xs, ys, ms = [], [], []
    for _ in range(B):
        k = rng.randrange(len(data['feats']))
        f, Y = data['feats'][k], data['ys'][k]
        T = len(f)
        a = rng.randrange(0, max(1, T - L)) // POOL * POOL
        x = f[a : a + L].clone()
        y = Y[:, a : a + L]
        n = len(x)
        if n < L:
            x = torch.cat([x, torch.zeros(L - n, FEAT, dtype=torch.uint8)])
            y = np.pad(y, ((0, 0), (0, L - n)))
        if augment:
            if rng.random() < 0.5:  # left and right swapped
                x = torch.cat([x[:, BANDS:], x[:, :BANDS]], 1)
            sh = rng.randint(-2, 2)  # transposed by a semitone or two
            if sh:
                x = x.view(L, 2, BANDS).roll(sh, 2)
                if sh > 0:
                    x[:, :, :sh] = 0
                else:
                    x[:, :, sh:] = 0
                x = x.reshape(L, FEAT)
            g = int(rng.uniform(-0.3, 0.3) / LOG_SPAN * 255)  # louder or quieter
            if g:
                x = (x.int() + g * (x > 0).int()).clamp(0, 255).to(torch.uint8)
        xs.append(x)
        ys.append(pool_targets(y))
        mk = np.zeros(L // POOL, np.float32)
        mk[: n // POOL] = 1
        ms.append(mk)
    return torch.stack(xs), ys, torch.from_numpy(np.stack(ms))


# ---------------------------------------------------------------------------
# Training
# ---------------------------------------------------------------------------
def train(args):
    dev = torch.device('mps' if torch.backends.mps.is_available() else 'cpu')
    tr = torch.load(args.train, weights_only=False)
    va = torch.load(args.val, weights_only=False)
    net = Net(eda=args.eda).to(dev)
    print(f'{sum(p.numel() for p in net.parameters()) / 1e6:.2f} M parameters, {len(tr["feats"])} training songs, {dev}')
    opt = torch.optim.AdamW(net.parameters(), lr=args.lr, weight_decay=0.01)
    sched = lambda s: min(1, s / 500) * 0.5 * (1 + math.cos(math.pi * min(1, s / args.steps)))
    rng = random.Random(1)
    t0 = time.time()
    best = -1
    for step in range(1, args.steps + 1):
        for g in opt.param_groups:
            g['lr'] = args.lr * sched(step)
        net.train()
        x, ys, m = batch(tr, args.batch, args.len, rng)
        x, m = x.to(dev), m.to(dev)
        with torch.autocast(dev.type, dtype=torch.bfloat16, enabled=args.amp):
            out = net(to_input(x)).float()
        if args.eda:
            loss = eda_loss(net, out, ys, m)
        else:
            tgt = pit_targets(out, ys, m)
            pw = torch.tensor(args.pos_weight, device=dev)
            loss = (F.binary_cross_entropy_with_logits(out, tgt, pos_weight=pw, reduction='none') * m[:, :, None]).sum() / (m.sum() * SLOTS)
        opt.zero_grad()
        loss.backward()
        nn.utils.clip_grad_norm_(net.parameters(), 1.0)
        opt.step()
        if step % 50 == 0:
            print(f'step {step}  loss {loss.item():.4f}  lr {args.lr * sched(step):.2e}  {time.time() - t0:.0f}s', flush=True)
        if step % args.eval_every == 0 or step == args.steps:
            f1 = evaluate(net, va, dev)
            print(f'  val frame F1 (one-to-one, per instrument) {100 * f1:.1f}', flush=True)
            if f1 > best:
                best = f1
                torch.save({'state': net.state_dict(), 'step': step, 'f1': f1, 'eda': args.eda}, args.out)
    print(f'best val {100 * best:.1f} → {args.out}')


@torch.no_grad()
def infer(net, f, dev):
    """Probabilities T' × SLOTS for a whole song (EDA: the attractors that exist, the rest zero)."""
    net.eval()
    T = len(f)
    L = (T + POOL - 1) // POOL * POOL
    x = torch.cat([f, torch.zeros(L - T, FEAT, dtype=torch.uint8)])[None].to(dev)
    out = net(to_input(x))
    if not net.eda:
        return torch.sigmoid(out)[0].cpu().numpy()
    mask = torch.ones(out.shape[:2], device=dev)
    a, ex = net.attractors(out, mask, SLOTS)
    keep = torch.sigmoid(ex[0]) >= 0.5
    # attractors exist while the probability holds; the first that does not ends the list
    n = int(torch.cumprod(keep.int(), 0).sum())
    P = torch.zeros(out.shape[1], SLOTS, device=dev)
    if n:
        P[:, :n] = torch.sigmoid(out[0] @ a[0, :n].T)
    return P.cpu().numpy()


@torch.no_grad()
def evaluate(net, data, dev, limit=30):
    """Mean per-instrument frame F1 on whole songs (at token resolution), one-to-one slots – a quick check;
    the real scores come from bench (nnscore.mjs) at frame resolution."""
    tot = 0
    n = 0
    for f, Y in list(zip(data['feats'], data['ys']))[:limit]:
        P = infer(net, f, dev) >= 0.5
        Yp = pool_targets(Y).astype(bool)
        n = min(len(P), Yp.shape[1])
        P, Yp = P[:n], Yp[:, :n]
        if not len(Yp):
            continue
        tp = Yp.astype(np.float32) @ P.astype(np.float32)
        f1 = 2 * tp / (Yp.sum(1)[:, None] + P.sum(0)[None, :] + 1e-9)
        r, c = linear_sum_assignment(-f1)
        tot += f1[r, c].sum() / len(Yp)
        n += 1
    return tot / max(1, n)


def predict(args):
    dev = torch.device('mps' if torch.backends.mps.is_available() else 'cpu')
    ck = torch.load(args.model, weights_only=False)
    net = Net(eda=ck.get('eda', False)).to(dev)
    net.load_state_dict(ck['state'])
    for p in read_list(args.list):
        f, _ = load_case(p)
        P = infer(net, torch.from_numpy(f.copy()), dev)
        # back to frames; 0..100, so that bench's threshold (50) is a probability of one half
        Pf = np.repeat(P, POOL, 0)[: len(f)]
        if len(Pf) < len(f):
            Pf = np.concatenate([Pf, np.zeros((len(f) - len(Pf), SLOTS), np.float32)])
        np.round(Pf * 100).astype(np.uint8).tofile(os.path.join(case_dir(p), 'pred.u8'))
    print('predictions written')


if __name__ == '__main__':
    ap = argparse.ArgumentParser()
    sub = ap.add_subparsers(dest='cmd', required=True)
    a = sub.add_parser('pack')
    a.add_argument('list')
    a.add_argument('out')
    a = sub.add_parser('train')
    a.add_argument('train')
    a.add_argument('val')
    a.add_argument('out')
    a.add_argument('--steps', type=int, default=8000)
    a.add_argument('--batch', type=int, default=6)
    a.add_argument('--len', type=int, default=4096)
    a.add_argument('--lr', type=float, default=3e-4)
    a.add_argument('--eval-every', type=int, default=500)
    a.add_argument('--amp', action='store_true', help='bfloat16 autocast (faster on the GPU)')
    a.add_argument('--eda', action='store_true', help='attractors (EEND-EDA) instead of fixed slots')
    a.add_argument('--pos-weight', type=float, default=1.0, help='weight of sounding frames (fixed slots)')
    a = sub.add_parser('predict')
    a.add_argument('model')
    a.add_argument('list')
    args = ap.parse_args()
    {'pack': pack, 'train': train, 'predict': predict}[args.cmd](args)

/* Pots with 1 to 8 limpers, or a raise and its callers, at tables of up to 10 seats: the whole hand, preflop to river, by external-sampling
 * Monte Carlo CFR. One traversal samples the board, every opponent's hand and the opponents' actions, and updates all of
 * the traverser's hands at once.
 *
 *   limped prep  OUT.bin BOARDS THREADS SEED              hand buckets on a pool of sampled boards
 *   limped train BUCKETS.bin OUT.bin key=value ...        solve and write the preflop answers (see usage())
 *
 * The game. Seats that folded before the decision change nothing, so a table is k limpers, j seats still to act before
 * the blinds, and the blinds: 36 games cover every pattern of limpers from 3- to 10-handed. The limpers hold the pool's
 * limping range (ranges file); from there on everyone, limpers included, plays the solved strategy. All stacks are equal.
 * open=X: the first of the k raised to X and the others called, with the ranges file's opening and calling hands (28 games).
 * straddle=1: a third blind, last to act, and everything counted in it; a table of ten then holds one seat fewer.
 *
 * The abstraction. Preflop keeps all 169 classes, and each decision is told apart by the raise level, the actor's and
 * raiser's roles, the limpers and callers in, and who is left to act. Postflop the hands are bucketed (texture x strength
 * and potential against a typical range, for one opponent up to twenty) and the public state is summarised (pkey).
 */
#include <math.h>
#include <pthread.h>
#include <stdatomic.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>

#define NH 1326
#define MAXP 10
#define MAXA 4
typedef uint64_t u64;
typedef uint32_t u32;
typedef uint16_t u16;
typedef uint8_t u8;

/* ------------------------------------------------------------------ cards: card = rank * 4 + suit, rank 0 = deuce */
static u8 HC[NH][2];
static u64 HM[NH];
static u16 HID[52][52];
static u8 CLS[NH]; /* 169 classes: row = high rank, suited above the diagonal; index = r1 * 13 + r2 as in class_of() */
static u8 STRAIGHT[8192];
static u16 TOP[6][8192];

static int class_of(int c1, int c2) {
    int r1 = c1 >> 2, r2 = c2 >> 2, s = (c1 & 3) == (c2 & 3);
    if (r1 < r2) { int t = r1; r1 = r2; r2 = t; }
    /* ace first: rows and columns from A (0) to 2 (12); suited = above the diagonal */
    int hi = 12 - r1, lo = 12 - r2;
    return s ? hi * 13 + lo : lo * 13 + hi;
}

static void init_cards(void) {
    int n = 0;
    for (int a = 0; a < 52; a++)
        for (int b = a + 1; b < 52; b++) {
            HC[n][0] = a; HC[n][1] = b; HM[n] = 1ull << a | 1ull << b;
            HID[a][b] = HID[b][a] = n; CLS[n] = class_of(a, b); n++;
        }
    for (int m = 0; m < 8192; m++) {
        STRAIGHT[m] = 0;
        for (int h = 12; h >= 4; h--)
            if (((m >> (h - 4)) & 31) == 31) { STRAIGHT[m] = h; break; }
        if (!STRAIGHT[m] && (m & 0x100F) == 0x100F) STRAIGHT[m] = 3;
        for (int k = 0; k < 6; k++) {
            int left = k, o = 0;
            for (int h = 12; h >= 0 && left; h--)
                if (m >> h & 1) { o |= 1 << h; left--; }
            TOP[k][m] = o;
        }
    }
}

static inline u32 eval7(const u16 *s) {
    u32 a = s[0], b = s[1], c = s[2], d = s[3], all = a | b | c | d;
    for (int i = 0; i < 4; i++)
        if (__builtin_popcount(s[i]) >= 5) {
            if (STRAIGHT[s[i]]) return 8u << 26 | STRAIGHT[s[i]];
            return 5u << 26 | TOP[5][s[i]]; /* seven cards hold no full house or quads beside a flush of five */
        }
    u32 ab = a & b, cd = c & d, quad = ab & cd;
    if (quad) return 7u << 26 | (u32)TOP[1][quad] << 13 | TOP[1][all & ~quad];
    u32 trip = (ab & (c | d)) | (cd & (a | b));
    u32 pair = ab | cd | ((a | b) & (c | d));
    if (trip) {
        u32 t = TOP[1][trip], p = pair & ~t;
        if (p) return 6u << 26 | t << 13 | TOP[1][p];
        if (STRAIGHT[all]) return 4u << 26 | STRAIGHT[all];
        return 3u << 26 | t << 13 | TOP[2][all & ~t];
    }
    if (STRAIGHT[all]) return 4u << 26 | STRAIGHT[all];
    if (pair) {
        u32 p = TOP[2][pair];
        if (__builtin_popcount(p) == 2) return 2u << 26 | p << 13 | TOP[1][all & ~p];
        return 1u << 26 | p << 13 | TOP[3][all & ~p];
    }
    return TOP[5][all];
}

/* --------------------------------------------------------------------------------------------------------- random */
typedef struct { u64 s[2]; } Rng;
static inline u64 rnd(Rng *r) {
    u64 a = r->s[0], b = r->s[1]; r->s[0] = b; a ^= a << 23; r->s[1] = a ^ b ^ (a >> 17) ^ (b >> 26);
    return r->s[1] + b;
}
static inline u32 below(Rng *r, u32 n) { return (u32)(((rnd(r) >> 32) * (u64)n) >> 32); }
static inline float unif(Rng *r) { return (rnd(r) >> 40) * (1.0f / 16777216.0f); }
static void seed(Rng *r, u64 s) {
    for (int i = 0; i < 2; i++) { s += 0x9E3779B97F4A7C15ull; u64 z = s; z = (z ^ (z >> 30)) * 0xBF58476D1CE4E5B9ull;
        z = (z ^ (z >> 27)) * 0x94D049BB133111EBull; r->s[i] = z ^ (z >> 31); }
    for (int i = 0; i < 8; i++) rnd(r);
}
static double now(void) { struct timespec t; clock_gettime(CLOCK_MONOTONIC, &t); return t.tv_sec + 1e-9 * t.tv_nsec; }

/* ======================================================================================================== buckets */
#define NF 5            /* features a hand is clustered on: E[hs^n], n = 1, 2, 4, 8, 20 */
#ifndef KPT
#define KPT 100         /* clusters a texture, flop and turn */
#endif
#define NTEX 3
#define NBF (KPT * NTEX)
#define RQ 64           /* river strength steps, x 4 textures */
#define NBR (RQ * 4)
#define NBMAX (NBF > NBR ? NBF : NBR)
static const int NBS[4] = {169, NBF, NBF, NBR};

typedef struct { u8 b[5]; u8 pad[3]; } Board;
typedef struct { u16 f, t, r, v; } Cell; /* flop, turn and river buckets; showdown rank on this board */
typedef struct { u32 magic, n; } Head;

static float OPPW[NH]; /* the range strength is measured against */

/* A typical range in a limped or raised pot: hands people play, at full weight; the rest at a little. */
static void init_oppw(void) {
    for (int h = 0; h < NH; h++) {
        int r1 = HC[h][1] >> 2, r2 = HC[h][0] >> 2, s = (HC[h][0] & 3) == (HC[h][1] & 3), g = r1 - r2;
        float w = 0.12f;
        if (g == 0) w = 1.0f;
        else if (r1 == 12) w = s || r2 >= 6 ? 1.0f : 0.6f;
        else if (r2 >= 8) w = 1.0f;
        else if (r1 == 11) w = s ? 0.9f : r2 >= 7 ? 0.7f : 0.2f;
        else if (s && g <= 2) w = 0.9f;
        else if (s && (g == 3 || r1 >= 9)) w = 0.5f;
        else if (g == 1 && r2 >= 4) w = 0.6f;
        else if (g == 2 && r2 >= 5) w = 0.35f;
        OPPW[h] = w;
    }
}

typedef struct { u32 v; u32 h; } RV;
static void rvsort(RV *a, RV *tmp, int n) { /* radix, 11 bits a pass over 32 */
    for (int p = 0; p < 3; p++) {
        int c[2049] = {0}, sh = p * 11;
        for (int i = 0; i < n; i++) c[((a[i].v >> sh) & 2047) + 1]++;
        for (int i = 0; i < 2048; i++) c[i + 1] += c[i];
        for (int i = 0; i < n; i++) tmp[c[(a[i].v >> sh) & 2047]++] = a[i];
        RV *t = a; a = tmp; tmp = t;
    }
    memcpy(tmp, a, n * sizeof *a); /* three passes end in the other array */
}

/* hs[h]: the chance hand h beats one opponent from OPPW on this full board (ties half); rank[h]: dense showdown rank */
static void river_hs(const u8 *bd, float *hs, u16 *rank) {
    u16 bs[4] = {0};
    u64 bm = 0;
    for (int i = 0; i < 5; i++) { bs[bd[i] & 3] |= 1 << (bd[i] >> 2); bm |= 1ull << bd[i]; }
    RV a[NH], tmp[NH];
    int n = 0;
    float tot = 0, cardw[52] = {0};
    for (int h = 0; h < NH; h++) {
        if (HM[h] & bm) { hs[h] = -1; if (rank) rank[h] = 0; continue; }
        u16 s[4] = {bs[0], bs[1], bs[2], bs[3]};
        int c = HC[h][0], d = HC[h][1];
        s[c & 3] |= 1 << (c >> 2); s[d & 3] |= 1 << (d >> 2);
        a[n].v = eval7(s); a[n++].h = h;
        tot += OPPW[h]; cardw[c] += OPPW[h]; cardw[d] += OPPW[h];
    }
    rvsort(a, tmp, n);
    float below_w = 0, bc[52] = {0};
    int rk = 0;
    for (int i = 0; i < n;) {
        int j = i;
        float gw = 0, gc[52];
        rk++;
        for (; j < n && a[j].v == a[i].v; j++) { gc[HC[a[j].h][0]] = 0; gc[HC[a[j].h][1]] = 0; }
        for (int q = i; q < j; q++) { int h = a[q].h; gw += OPPW[h]; gc[HC[h][0]] += OPPW[h]; gc[HC[h][1]] += OPPW[h]; }
        for (int q = i; q < j; q++) {
            int h = a[q].h, c = HC[h][0], d = HC[h][1];
            float win = below_w - bc[c] - bc[d];
            float tie = gw - gc[c] - gc[d] + OPPW[h];
            float all = tot - cardw[c] - cardw[d] + OPPW[h];
            hs[h] = (win + 0.5f * tie) / all;
            if (hs[h] < 0) hs[h] = 0;
            if (rank) rank[h] = rk;
        }
        for (int q = i; q < j; q++) { int h = a[q].h; below_w += OPPW[h]; bc[HC[h][0]] += OPPW[h]; bc[HC[h][1]] += OPPW[h]; }
        i = j;
    }
}

static void addf(const float *hs, float *sum, u16 *cnt) {
    for (int h = 0; h < NH; h++) {
        float x = hs[h];
        if (x < 0) continue;
        float x2 = x * x, x4 = x2 * x2, x8 = x4 * x4, x16 = x8 * x8, *f = sum + h * NF;
        f[0] += x; f[1] += x2; f[2] += x4; f[3] += x8; f[4] += x16 * x4; cnt[h]++;
    }
}

/* dry, wet (a flush draw or three to a straight), or made (monotone or paired) */
static int texture(const u8 *b, int n) {
    int sc[4] = {0}, rc[13] = {0}, m = 0, ms = 0, pr = 0;
    for (int i = 0; i < n; i++) { sc[b[i] & 3]++; rc[b[i] >> 2]++; m |= 1 << (b[i] >> 2); }
    for (int i = 0; i < 4; i++) if (sc[i] > ms) ms = sc[i];
    for (int i = 0; i < 13; i++) if (rc[i] > 1) pr = 1;
    if (ms >= 3 || pr) return 2;
    int run = 0;
    for (int i = 0; i <= 8; i++) if (__builtin_popcount((m >> i) & 31) >= 3) run = 1;
    return ms == 2 || run;
}
static int rtexture(const u8 *b) { /* no flush or pair; paired; three of a suit; four of a suit */
    int sc[4] = {0}, rc[13] = {0}, ms = 0, pr = 0;
    for (int i = 0; i < 5; i++) { sc[b[i] & 3]++; rc[b[i] >> 2]++; }
    for (int i = 0; i < 4; i++) if (sc[i] > ms) ms = sc[i];
    for (int i = 0; i < 13; i++) if (rc[i] > 1) pr = 1;
    return ms >= 4 ? 3 : ms == 3 ? 2 : pr;
}
static int rstep(float x) { /* finer at the top, where a multiway river is decided */
    if (x > 1) x = 1; /* the nuts can round to just over 1, whose powf is no number: they landed among the worst hands */
    float y = x < 0.5f ? x * 0.5f : 0.25f + (1 - powf(1 - (x - 0.5f) * 2, 0.55f)) * 0.75f;
    int q = (int)(y * RQ);
    return q < 0 ? 0 : q >= RQ ? RQ - 1 : q;
}

typedef struct { float mean[NF], inv[NF], c[KPT][NF]; } Clus;

static int nearest(const Clus *k, const float *f) {
    float y[NF], best = 1e30f; int bi = 0;
    for (int d = 0; d < NF; d++) y[d] = (f[d] - k->mean[d]) * k->inv[d];
    for (int i = 0; i < KPT; i++) {
        float s = 0;
        for (int d = 0; d < NF; d++) { float e = y[d] - k->c[i][d]; s += e * e; }
        if (s < best) { best = s; bi = i; }
    }
    return bi;
}

static void kmeans(Clus *k, const float *x, int n, Rng *r) {
    double m[NF] = {0}, v[NF] = {0};
    for (int i = 0; i < n; i++) for (int d = 0; d < NF; d++) m[d] += x[i * NF + d];
    for (int d = 0; d < NF; d++) m[d] /= n;
    for (int i = 0; i < n; i++) for (int d = 0; d < NF; d++) { double e = x[i * NF + d] - m[d]; v[d] += e * e; }
    for (int d = 0; d < NF; d++) { k->mean[d] = m[d]; k->inv[d] = 1 / sqrt(v[d] / n + 1e-12); }
    float *best = malloc(n * sizeof(float));
    for (int i = 0; i < n; i++) best[i] = 1e30f;
    for (int c = 0; c < KPT; c++) { /* k-means++ */
        int pick = 0;
        if (c == 0) pick = below(r, n);
        else {
            double s = 0; for (int i = 0; i < n; i++) s += best[i];
            double u = s * unif(r); for (pick = 0; pick < n - 1 && (u -= best[pick]) > 0; pick++);
        }
        for (int d = 0; d < NF; d++) k->c[c][d] = (x[pick * NF + d] - k->mean[d]) * k->inv[d];
        for (int i = 0; i < n; i++) {
            float s = 0;
            for (int d = 0; d < NF; d++) { float e = (x[i * NF + d] - k->mean[d]) * k->inv[d] - k->c[c][d]; s += e * e; }
            if (s < best[i]) best[i] = s;
        }
    }
    free(best);
    for (int it = 0; it < 30; it++) {
        static double sum[KPT][NF]; static int cnt[KPT];
        memset(sum, 0, sizeof sum); memset(cnt, 0, sizeof cnt);
        for (int i = 0; i < n; i++) { int b = nearest(k, x + i * NF); cnt[b]++; for (int d = 0; d < NF; d++) sum[b][d] += (x[i * NF + d] - k->mean[d]) * k->inv[d]; }
        for (int c = 0; c < KPT; c++) if (cnt[c]) for (int d = 0; d < NF; d++) k->c[c][d] = sum[c][d] / cnt[c];
    }
    /* clusters in order of E[hs], so that a bucket's number reads as strength */
    for (int i = 1; i < KPT; i++) for (int j = i; j && k->c[j][0] < k->c[j - 1][0]; j--) {
        float t[NF]; memcpy(t, k->c[j], sizeof t); memcpy(k->c[j], k->c[j - 1], sizeof t); memcpy(k->c[j - 1], t, sizeof t); }
}

typedef struct { u8 c[3]; int mult; } Flop;
static Flop FL[1755];
static int NFL;
static void init_flops(void) {
    static int seen[52 * 52 * 52];
    int perm[24][4], np = 0;
    for (int a = 0; a < 4; a++) for (int b = 0; b < 4; b++) for (int c = 0; c < 4; c++) {
        int d = 6 - a - b - c;
        if (a == b || a == c || b == c) continue;
        perm[np][0] = a; perm[np][1] = b; perm[np][2] = c; perm[np++][3] = d;
    }
    for (int a = 0; a < 52; a++) for (int b = a + 1; b < 52; b++) for (int c = b + 1; c < 52; c++) {
        int best = 1 << 30;
        for (int p = 0; p < 24; p++) {
            int x[3] = {(a & ~3) | perm[p][a & 3], (b & ~3) | perm[p][b & 3], (c & ~3) | perm[p][c & 3]};
            for (int i = 0; i < 2; i++) for (int j = 0; j < 2 - i; j++) if (x[j] > x[j + 1]) { int t = x[j]; x[j] = x[j + 1]; x[j + 1] = t; }
            int id = (x[0] * 52 + x[1]) * 52 + x[2];
            if (id < best) best = id;
        }
        if (!seen[best]) { FL[NFL].c[0] = best / 2704; FL[NFL].c[1] = best / 52 % 52; FL[NFL].c[2] = best % 52; FL[NFL].mult = 0; seen[best] = ++NFL; }
        FL[seen[best] - 1].mult++;
    }
}

typedef struct {
    int stage, n;
    atomic_int next;
    float *ff;           /* flop features [NFL][NH][NF] */
    float *tf;           /* turn features of the sampled boards [n][NH][NF] */
    Board *bd; int *fi; Cell *cell; Clus *fk, *tk;
} Prep;
static Prep P;

static void *prep_worker(void *_) {
    (void)_;
    float hs[NH];
    for (;;) {
        int i = atomic_fetch_add(&P.next, 1);
        if (P.stage == 0) {
            if (i >= NFL) return 0;
            float *f = P.ff + (size_t)i * NH * NF; u16 cnt[NH] = {0};
            u8 b[5] = {FL[i].c[0], FL[i].c[1], FL[i].c[2]};
            for (int t = 0; t < 52; t++) for (int r = t + 1; r < 52; r++) {
                if (t == b[0] || t == b[1] || t == b[2] || r == b[0] || r == b[1] || r == b[2]) continue;
                b[3] = t; b[4] = r; river_hs(b, hs, 0); addf(hs, f, cnt);
            }
            for (int h = 0; h < NH; h++) for (int d = 0; d < NF; d++) f[h * NF + d] = cnt[h] ? f[h * NF + d] / cnt[h] : -1;
        } else if (P.stage == 1) {
            if (i >= P.n) return 0;
            float *f = P.tf + (size_t)i * NH * NF; u16 cnt[NH] = {0};
            u8 b[5]; memcpy(b, P.bd[i].b, 5);
            for (int r = 0; r < 52; r++) {
                if (r == b[0] || r == b[1] || r == b[2] || r == b[3]) continue;
                b[4] = r; river_hs(b, hs, 0); addf(hs, f, cnt);
            }
            for (int h = 0; h < NH; h++) for (int d = 0; d < NF; d++) f[h * NF + d] = cnt[h] ? f[h * NF + d] / cnt[h] : -1;
        } else {
            if (i >= P.n) return 0;
            Cell *c = P.cell + (size_t)i * NH; u16 rk[NH];
            const u8 *b = P.bd[i].b;
            river_hs(b, hs, rk);
            int tf = texture(b, 3), tt = texture(b, 4), tr = rtexture(b);
            for (int h = 0; h < NH; h++) {
                if (hs[h] < 0) { c[h] = (Cell){0, 0, 0, 0}; continue; }
                c[h].f = tf * KPT + nearest(P.fk + tf, P.ff + ((size_t)P.fi[i] * NH + h) * NF);
                c[h].t = tt * KPT + nearest(P.tk + tt, P.tf + ((size_t)i * NH + h) * NF);
                c[h].r = tr * RQ + rstep(hs[h]);
                c[h].v = rk[h];
            }
        }
    }
}
static void prep_run(int stage, int th) {
    pthread_t t[64]; P.stage = stage; atomic_store(&P.next, 0); double t0 = now();
    for (int i = 0; i < th; i++) pthread_create(t + i, 0, prep_worker, 0);
    for (int i = 0; i < th; i++) pthread_join(t[i], 0);
    fprintf(stderr, "prep stage %d: %.1fs\n", stage, now() - t0);
}

static int prep(const char *out, int n, int th, u64 sd) {
    Rng r; seed(&r, sd);
    init_flops();
    P.n = n;
    P.ff = calloc((size_t)NFL * NH * NF, 4); P.tf = calloc((size_t)n * NH * NF, 4);
    P.bd = calloc(n, sizeof(Board)); P.fi = calloc(n, sizeof(int)); P.cell = calloc((size_t)n * NH, sizeof(Cell));
    P.fk = calloc(NTEX, sizeof(Clus)); P.tk = calloc(NTEX, sizeof(Clus));
    for (int i = 0; i < n; i++) {
        int u = below(&r, 22100), f = 0;
        while ((u -= FL[f].mult) >= 0) f++;
        P.fi[i] = f; memcpy(P.bd[i].b, FL[f].c, 3);
        u64 m = 1ull << FL[f].c[0] | 1ull << FL[f].c[1] | 1ull << FL[f].c[2];
        for (int q = 3; q < 5; q++) { int c; do c = below(&r, 52); while (m >> c & 1); m |= 1ull << c; P.bd[i].b[q] = c; }
    }
    prep_run(0, th); prep_run(1, th);
    for (int st = 0; st < 2; st++) for (int tx = 0; tx < NTEX; tx++) {
        int want = 150000, got = 0; float *x = malloc((size_t)want * NF * 4);
        for (long tries = 0; got < want && tries < 400L * want; tries++) {
            int i = below(&r, n), h = below(&r, NH);
            if (texture(P.bd[i].b, 3 + st) != tx) continue;
            const float *f = st ? P.tf + ((size_t)i * NH + h) * NF : P.ff + ((size_t)P.fi[i] * NH + h) * NF;
            if (f[0] < 0) continue;
            memcpy(x + got++ * NF, f, NF * 4);
        }
        kmeans((st ? P.tk : P.fk) + tx, x, got, &r); free(x);
    }
    prep_run(2, th);
    FILE *f = fopen(out, "wb"); Head hd = {0x4C4D5031, n};
    if (!f) { perror(out); return 1; }
    fwrite(&hd, sizeof hd, 1, f); fwrite(P.fk, sizeof(Clus), NTEX, f); fwrite(P.tk, sizeof(Clus), NTEX, f);
    fwrite(P.bd, sizeof(Board), n, f); fwrite(P.cell, sizeof(Cell), (size_t)n * NH, f);
    return fclose(f) != 0;
}

/* ===================================================================================================== the solver */
static struct {
    float stack, rake, cap;
    int threads, epochs, nmin, nmax, kmin, openlimp, seats0, evalit;
    long iters;
    u64 seed;
    float explore, xw; /* the share of traversals that force one preflop action, and the weight of what they teach */
    float own; /* floor on the weight of a hand the traverser doesn't bring to a postflop spot */
    int post; /* players in, from which postflop decisions are written too, with their values; 0 for none */
    float open; /* 0: the seats before the first solved one limped. Else the first of them raised to this and the rest called */
    int strad; /* the big blind is a straddle: a third blind, last to act, with a half and a quarter of it posted before */
} O = {100, 0, 0, 4, 60, 3, 10, 1, 0, 0, 0, 1000000, 1, 0.2f, 0.05f, 0.02f, 0, 0, 0};

typedef struct { int k, j; } Game; /* seats that limped (or raised and called), seats behind them before the blinds */
static Game GM[64]; static int NG;
static inline int players(Game g) { return g.k + g.j + 2 + O.strad; }

/* what the seats already in hold: a first limper and a later one; or whoever raised (early, middling, late) and a caller with
 * 0, 1, 2, 3, 4 or more callers in */
static float LIMPW[NH], OVERW[NH], OPENW[3][NH], CALLW[5][NH];
static const float *pool(Game g, int p) {
    if (O.open <= 0) return p ? OVERW : LIMPW;
    int b = g.k + g.j - 1; /* seats behind the raiser, before the blinds */
    return p ? CALLW[p > 5 ? 4 : p - 1] : OPENW[b >= 3 ? 0 : b == 2 ? 1 : 2];
}
static inline float posted(int n, int q) { return q == n - 1 ? 1 : q == n - 2 ? 0.5f : O.strad && q == n - 3 ? 0.25f : 0; }
static Board *BD; static Cell *CELL; static int NB;
static u16 HPERM[24][NH]; static u8 CPERM[24][52];

/* the infoset rows: a hash from the public key to nb x na regrets and nb x na average weights */
typedef struct { _Atomic u64 key; _Atomic(float *) row; atomic_uint n; } Slot;
#define SLOTS (1u << 23)
static Slot *SL;
static atomic_ulong NROWS, NBYTES;
#define CHUNK (1ul << 24)
typedef struct { char *p; size_t left; } Arena;

static inline u64 mix(u64 x) { x ^= x >> 31; x *= 0x7FB5D329728EA185ull; x ^= x >> 27; x *= 0x81DADEF4BC2DD44Dull; return x ^ x >> 33; }

/* does a decision keep what its actions are worth: every one before the flop, and after it those with O.post in or more */
static inline int valued(u64 k) { return (k & 1) || (O.post && (int)(k >> 4 & 15) >= O.post); }
static inline int street_of(u64 k) { return k & 1 ? 0 : k >> 2 & 3; }
static inline u32 mask_of(u64 k) { return (k & 1 ? k >> 24 : k >> 34) & 31; }

static float *row_of(u64 key, int nb, int na, Arena *ar, Slot **sl) {
    u32 i = mix(key) & (SLOTS - 1);
    for (;; i = (i + 1) & (SLOTS - 1)) {
        u64 k = atomic_load_explicit(&SL[i].key, memory_order_acquire);
        if (k == 0) {
            u64 z = 0;
            if (atomic_compare_exchange_strong(&SL[i].key, &z, key)) {
                size_t sz = (size_t)nb * na * (valued(key) ? 5 : 2) * 4; /* + EV sum, EV square sum, EV weight */
                sz = (sz + 63) & ~63ul;
                if (ar->left < sz) { ar->p = calloc(1, CHUNK + 64); ar->p += 64 - ((uintptr_t)ar->p & 63); ar->left = CHUNK; }
                float *r = (float *)ar->p; ar->p += sz; ar->left -= sz;
                atomic_fetch_add(&NROWS, 1); atomic_fetch_add(&NBYTES, sz);
                atomic_store_explicit(&SL[i].row, r, memory_order_release);
                *sl = SL + i;
                return r;
            }
            k = z;
        }
        if (k == key) {
            float *r;
            while (!(r = atomic_load_explicit(&SL[i].row, memory_order_acquire)));
            *sl = SL + i;
            return r;
        }
    }
}

/* the hand's public state */
typedef struct {
    float inv[MAXP], cur, base, pot; /* chips in, the bet to match, the bet to match when this street began, all chips in */
    float spot;                      /* the pot when this street began */
    float faced;                     /* the last bet or raise over the pot before it */
    u16 live, need, limped, called;  /* still in; still to act; limped (seats before the blinds); called the last raise */
    int8_t last, street, level, raiser, sbin, pagg, ptype; /* last to act; raises this street; who; SB completed */
    int8_t hist;                     /* last street: 0 checked through, else who bet it last + 1 */
    int8_t hist2;                    /* the street before that */
    int8_t pf0;                      /* who made the first preflop raise */
} St;

typedef struct {
    Rng r; Arena ar;
    int n, k, tr, eval, N, bdi;
    int8_t pidx[MAXP], ord[MAXP]; /* seat to postflop order and back */
    u16 obk[MAXP][4]; u16 orank[MAXP];
    int ncls[NH];
    u16 hb[4][NH]; u16 hr[NH]; float w[NH]; int b0[4], b1[4]; /* the buckets this board's texture can hold */
    float *stk; size_t sp;
    double nodes;
    int quiet; /* evaluating without adding to what the decisions' actions are worth */
    int xp, dev; /* an exploring traversal; it has left the played line */
    double won[64][MAXP], wt[64][MAXP], sq[64][MAXP], cnt[64][MAXP]; /* evaluating: what each seat of each game wins, times its
                                       * hands' weight; that weight; a deal's mean squared; the deals */
} T;

enum { FOLD, CALL, RAISE, BIG, JAM };
typedef struct { int n; u8 code[MAXA]; float to[MAXA]; u32 mask; } Acts;

static inline int pc(u32 x) { return __builtin_popcount(x); }

static void add_act(Acts *a, int code, float to) { a->code[a->n] = code; a->to[a->n++] = to; a->mask |= 1u << code; }

static void pre_acts(const T *t, const St *s, int p, Acts *a) {
    int n = t->n, sb = p == n - 2, bb = p == n - 1;
    float S = O.stack;
    a->n = 0; a->mask = 0;
    int k = pc(s->limped);
    if (s->inv[p] < s->cur - 1e-6f) add_act(a, FOLD, 0);
    int canlimp = s->level > 0 || k + s->sbin > 0 || bb || O.openlimp == 2 || (O.openlimp == 1 && sb);
    if (canlimp) add_act(a, CALL, s->cur);
    if (s->cur >= S - 1e-6f) return;
    /* the engine's sizes (gto/advisor.py _default_size): extra is what the others still in, not the raiser, put in past
     * their blinds, so a limper adds 1, a completed small blind a half and a caller the whole raise */
    float to, extra = 0, by = p >= n - 2 - O.strad ? 4 : 3;
    for (int q = 0; q < n; q++) if (q != p && q != s->raiser && s->live >> q & 1) extra += s->inv[q] - posted(n, q);
    if (s->level == 0) to = extra > 0 ? by + extra : sb ? 3.0f : 2.5f;
    else if (s->level == 1) to = (bb && s->raiser == n - 2 && extra == 0 ? 10 / 3.0f : by) * s->cur + extra;
    else if (s->level == 2 || S > 200) to = 2.3f * s->cur + extra; /* (deeper, a fifth bet needn't be all-in) */
    else to = S;
    if (to > 0.4f * S) to = S;
    if (to < 2 * s->cur - 1 && to < S) to = 2 * s->cur;
    if (to < S) add_act(a, RAISE, to);
    /* shallow, straight all-in too; over limpers not at 50bb, where the pool's limps (never a trap here) made it look good:
     * 0.1 to 0.5bb over raising with AQo or 77, a margin a few trapped aces would take back */
    if (to >= S || S <= (s->level ? 50 : 40)) add_act(a, JAM, S);
}

static float BET1[4] = {0, 0.33f, 0.5f, 0.5f}, BET2[4] = {0, 0.75f, 1.0f, 1.0f}, RAISE_BY = 0.6f;

static void post_acts(const St *s, int p, Acts *a) {
    float S = O.stack, left = S - s->cur;
    a->n = 0; a->mask = 0;
    if (s->level == 0) {
        add_act(a, CALL, s->cur);
        float b1 = BET1[s->street] * s->pot, b2 = BET2[s->street] * s->pot;
        if (b1 < 0.6f * left) {
            add_act(a, RAISE, s->cur + (b1 < 1 ? 1 : b1));
            if (b2 < 0.6f * left) add_act(a, BIG, s->cur + (b2 < 1 ? 1 : b2)); else add_act(a, JAM, S);
        } else add_act(a, JAM, S);
        return;
    }
    add_act(a, FOLD, 0); add_act(a, CALL, s->cur);
    if (s->cur >= S - 1e-6f) return;
    float call = s->cur - s->inv[p], by = RAISE_BY * (s->pot + call);
    if (by < s->cur - s->base) by = s->cur - s->base;
    if (s->level >= 3 || by >= 0.5f * left) add_act(a, JAM, S); else add_act(a, RAISE, s->cur + by);
}

/* who did it, as preflop keys tell seats apart: before the blinds, a limper, SB, BB */
static inline int role(const T *t, const St *s, int p) { return p == t->n - 1 ? 3 : p == t->n - 2 ? 2 : s->limped >> p & 1 ? 1 : 0; }

/* the seats a raiser before the blinds still had behind it: how wide it raises */
static inline int behind(const T *t, const St *s, int p) { int j = t->n - 3 - p; return role(t, s, p) ? 0 : j > 7 ? 7 : j; }

static u64 pre_key(const T *t, const St *s, int p, u32 mask) {
    int left = 0;
    for (int q = 0; q < t->n; q++) if (q != p && s->need >> q & 1) left++;
    u64 k = 1; /* a preflop key ends in 1 */
    int r = role(t, s, p), acted = 0;
    if (s->raiser >= 0) acted = s->pf0 == p && s->level > 1 ? 1 : s->inv[p] > (p == t->n - 1 || r == 1 || (r == 2 && s->sbin) ? 1.01f : r == 2 ? 0.51f : O.strad && p == t->n - 3 ? 0.26f : 0.01f) ? 2 : 0;
    int callers = pc(s->called & s->live);
    k |= (u64)s->level << 1 | (u64)r << 4 | (u64)acted << 6 | (u64)left << 8 | (u64)pc(s->limped) << 12 | (u64)s->sbin << 16
       | (u64)(s->limped >> t->k != 0) << 39; /* a solved seat limped too: not the pool's range */
    if (s->level) k |= (u64)role(t, s, s->raiser) << 17 | (u64)(t->pidx[p] > t->pidx[s->raiser]) << 19 | (u64)(callers > 3 ? 3 : callers) << 20
                     | (u64)behind(t, s, s->raiser) << 31;
    if (s->level > 1) k |= (u64)role(t, s, s->pf0) << 34 | (u64)behind(t, s, s->pf0) << 36;
    k |= (u64)mask << 24 | (u64)(t->n == 2) << 30 | (u64)(O.strad && p == t->n - 3) << 40; /* the small blind under a straddle */
    return k;
}

static u64 post_key(const T *t, const St *s, int p, u32 mask) {
    int nl = 0, before = 0, after = 0, left = 0;
    for (int q = 0; q < t->n; q++) if (s->live >> q & 1) {
        nl++;
        if (t->pidx[q] < t->pidx[p]) before++; else if (q != p) after++;
        if (q != p && s->need >> q & 1) left++;
    }
    float spr = (O.stack - s->base) / s->spot;
    /* The cuts here and in `size` keep clear of any value a size can come to. A raise of 0.8 of the pot sat on a cut at 0.8:
     * gcc's fast maths rounded it one way where the traverser had raised and the other where an opponent had, so each seat
     * learned an answer the other never met, and the two blinds won 7bb between them. */
    int sb = spr < 0.7031f ? 0 : spr < 1.4037f ? 1 : spr < 2.6043f ? 2 : spr < 4.5059f ? 3 : spr < 8.0083f ? 4 : spr < 14.0117f ? 5 : spr < 26.0131f ? 6 : 7;
    int agg = s->pagg < 0 || !(s->live >> s->pagg & 1) ? 0 : s->pagg == p ? 1 : t->pidx[s->pagg] < t->pidx[p] ? 2 : 3;
    int who = s->ptype == 0 ? (p == t->n - 1 ? 0 : p == t->n - 2 ? 1 : p < t->k ? 2 : 3) : (s->limped >> p & 1) ? 1 : p >= t->n - 2 - O.strad ? 2 : 0;
    int h1 = s->hist == 0 ? 0 : s->hist == p + 1 ? 1 : 2, h2 = s->hist2 == 0 ? 0 : s->hist2 == p + 1 ? 1 : 2;
    int callers = pc(s->called & s->live);
    int size = s->level == 0 ? 0 : s->cur >= O.stack - 1e-4f ? 3 : s->faced < 0.4237f ? 0 : s->faced < 0.8139f ? 1 : 2;
    u64 k = 2;
    k |= (u64)s->street << 2 | (u64)(nl > 8 ? 8 : nl) << 4 | (u64)(before > 2 ? 2 : before) << 8 | (u64)(after > 2 ? 2 : after) << 10
       | (u64)sb << 12 | (u64)s->ptype << 15 | (u64)agg << 17 | (u64)who << 19 | (u64)h1 << 21 | (u64)h2 << 23
       | (u64)(s->level > 3 ? 3 : s->level) << 25 | (u64)size << 27 | (u64)(callers > 2 ? 2 : callers) << 29
       | (u64)(left > 2 ? 2 : left) << 31 | (u64)(s->inv[p] > s->base + 1e-4f) << 33 | (u64)mask << 34
       | (u64)(s->pf0 >= 0 && behind(t, s, s->pf0) >= 2) << 39 | (u64)(s->limped >> t->k != 0) << 40;
    return k;
}

static void apply(const T *t, St *s, int p, int code, float to) {
    (void)t;
    s->last = p; s->need &= ~(1u << p);
    if (code == FOLD) { s->live &= ~(1u << p); s->called &= ~(1u << p); return; }
    float d = to - s->inv[p];
    if (code == CALL) {
        /* (in a raised game `limped` is who called the first raise, and sbin the small blind who did) */
        if (s->street == 0 && s->level == (O.open > 0)) { if (p == t->n - 2) s->sbin = 1; else if (p < t->n - 2) s->limped |= 1u << p; }
        if (s->level) s->called |= 1u << p;
        s->pot += d; s->inv[p] = to;
        return;
    }
    s->faced = (to - s->cur) / (s->pot + s->cur - s->inv[p]);
    s->pot += d; s->inv[p] = to; s->cur = to; s->level++; s->raiser = p; s->called = 0;
    if (s->street == 0 && s->level == 1) s->pf0 = p;
    s->need = s->live & ~(1u << p);
}

static void next_street(St *s, u16 live) {
    if (s->street == 0) { s->pagg = s->raiser; s->ptype = s->level > 2 ? 2 : s->level; s->hist = s->hist2 = 0; }
    else { s->hist2 = s->hist; s->hist = s->raiser >= 0 ? s->raiser + 1 : 0; }
    s->street++; s->level = 0; s->raiser = -1; s->called = 0; s->base = s->cur; s->spot = s->pot; s->need = live; s->last = -1; s->faced = 0;
}

static inline float take(const St *s, float pot) { /* no flop, no drop */
    if (s->street == 0 || O.rake <= 0) return 0;
    float r = O.rake * pot;
    return r > O.cap ? O.cap : r;
}

static int next_actor(const T *t, const St *s) {
    if (s->street == 0) {
        for (int i = 1; i <= t->n; i++) { int p = (s->last + i + t->n) % t->n; if (s->need >> p & 1) return p; }
    } else {
        int at = s->last < 0 ? -1 : t->pidx[s->last];
        for (int i = 1; i <= t->n; i++) { int p = t->ord[(at + i + t->n) % t->n]; if (s->need >> p & 1) return p; }
    }
    return -1;
}

static inline float *grab(T *t) { float *x = t->stk + t->sp; t->sp += NH + 2; return x; }

/* Strategy of one bucket: regret matching, or the average when evaluating. Other threads are writing these numbers, so
 * each is read once: a sum taken from a second read once gave a strategy that added up to millions, about one run in eight. */
static inline void sigma(const float *q, int na, float *out) {
    float s = 0;
    for (int a = 0; a < na; a++) { float x; __atomic_load(q + a, &x, __ATOMIC_RELAXED); x = x > 0 ? x : 0; out[a] = x; s += x; }
    if (s > 1e-20f) { s = 1 / s; for (int a = 0; a < na; a++) out[a] *= s; }
    else for (int a = 0; a < na; a++) out[a] = 1.0f / na;
}

static void walk(T *t, St *s, const float *reach, float *out) {
    int n = t->n, tr = t->tr, N = t->N;

    for (;;) {
        if (pc(s->live) == 1) { /* everyone else folded */
            float second = 0;
            for (int q = 0; q < n; q++) if (q != tr && s->inv[q] > second) second = s->inv[q];
            float over = s->inv[tr] > second ? s->inv[tr] - second : 0;
            float v = s->pot - take(s, s->pot - over) - s->inv[tr];
            for (int i = 0; i < N; i++) out[i] = v;
            return;
        }
        if (!s->need) {
            int allin = s->cur >= O.stack - 1e-4f;
            if (s->street == 3 || allin) {
                if (s->street == 0) s->street = 1; /* an all-in called preflop is raked */
                int best = -1, ties = 0;
                for (int q = 0; q < n; q++) if (q != tr && s->live >> q & 1) {
                    int v = t->orank[q];
                    if (v > best) { best = v; ties = 1; } else if (v == best) ties++;
                }
                float net = s->pot - take(s, s->pot), lose = -s->inv[tr], win = net + lose, tie = net / (ties + 1) + lose;
                const u16 *hr = t->hr;
                for (int i = 0; i < N; i++) out[i] = hr[i] > best ? win : hr[i] == best ? tie : lose;
                return;
            }
            next_street(s, s->live);
            continue;
        }
        int p = next_actor(t, s), st = s->street;
        Acts a;
        if (st == 0) pre_acts(t, s, p, &a); else post_acts(s, p, &a);
        int na = a.n, nb = NBS[st];
        if (na == 1) { apply(t, s, p, a.code[0], a.to[0]); continue; }
        Slot *sl;
        u64 key = st == 0 ? pre_key(t, s, p, a.mask) : post_key(t, s, p, a.mask);
        float *R = row_of(key, nb, na, &t->ar, &sl), *A = R + nb * na;
        const float *Q = t->eval ? A : R;
        if (t->xp && !t->dev) {
            /* play is forced off the line once, before the flop, by anyone; only what follows it is learned from */
            if (st) { for (int i = 0; i < N; i++) out[i] = 0; return; }
            int c;
            if (p == tr) { /* one of its own actions, no branching: the hands keep how often they take it */
                c = below(&t->r, na - (a.code[0] == FOLD)) + (a.code[0] == FOLD);
                float *ra = grab(t);
                for (int i = 0; i < N; i++) { float g[MAXA]; sigma(Q + t->hb[0][i] * na, na, g); ra[i] = reach[i] * g[c]; }
                reach = ra;
            } else if (below(&t->r, 3) == 0) { c = below(&t->r, na); t->dev = 1; }
            else { float g[MAXA], u = unif(&t->r); sigma(Q + t->obk[p][0] * na, na, g); for (c = 0; c < na - 1 && (u -= g[c]) >= 0; c++); }
            apply(t, s, p, a.code[c], a.to[c]);
            continue;
        }
        if (p != tr) {
            float sg[MAXA]; sigma(Q + t->obk[p][st] * na, na, sg);
            float u = unif(&t->r); int c = 0;
            while (c < na - 1 && (u -= sg[c]) >= 0) c++;
            while (c && sg[c] <= 0) c--;
            apply(t, s, p, a.code[c], a.to[c]);
            continue;
        }
        /* the traverser: every action, for every hand */
        t->nodes++;
        if (!(rnd(&t->r) & 15)) atomic_fetch_add_explicit(&sl->n, 16, memory_order_relaxed); /* a sampled count: every visit's was contended */
        size_t mark = t->sp;
        float sg[NBMAX * MAXA];
        for (int b = t->b0[st]; b < t->b1[st]; b++) sigma(Q + b * na, na, sg + b * na);
        const u16 *restrict hb = t->hb[st];
        float *va[MAXA], *ph[MAXA], *ra = grab(t);
        for (int c = 0; c < na; c++) { va[c] = grab(t); ph[c] = grab(t); }
        for (int i = 0; i < N; i++) { const float *g = sg + hb[i] * na; for (int c = 0; c < na; c++) ph[c][i] = g[c]; }
        for (int i = 0; i < N; i++) out[i] = 0;
        for (int c = 0; c < na; c++) {
            float *restrict v = va[c], *restrict q = ph[c];
            if (a.code[c] == FOLD) { float x = -s->inv[tr]; for (int i = 0; i < N; i++) v[i] = x; }
            else {
                for (int i = 0; i < N; i++) ra[i] = reach[i] * q[i];
                St z = *s; apply(t, &z, p, a.code[c], a.to[c]);
                walk(t, &z, ra, v);
            }
            for (int i = 0; i < N; i++) out[i] += q[i] * v[i];
        }
        const float *w = t->w;
        if (t->eval) {
            if (valued(key) && !t->quiet) { /* after the flop: over folding now, in pots, each hand counted as often as it gets here */
                float *E = A + nb * na, *E2 = E + nb * na, *W = E2 + nb * na, off = st ? s->inv[tr] : 0, per = st ? 1 / s->pot : 1;
                for (int c = 0; c < na; c++) for (int i = 0; i < N; i++) {
                    int j = hb[i] * na + c; float v = (va[c][i] + off) * per, u = st ? w[i] * (reach[i] + 1e-3f) : w[i];
                    E[j] += u * v; E2[j] += u * v * v; W[j] += u;
                }
            }
        } else {
            /* preflop a class is its own infoset; postflop a bucket is many hands, each counted as often as it gets here
             * (plus a little, so that a hand that never comes still answers, here and in the average) */
            float fl = st ? O.own : 1, own = st ? 1 : 0, xw = t->xp ? O.xw : 1;
            for (int i = 0; i < N; i++) {
                float *r = R + hb[i] * na, *m = A + hb[i] * na, u = xw * w[i] * (own * reach[i] + fl), x = xw * w[i] * (reach[i] + 1e-3f), o = out[i];
                for (int c = 0; c < na; c++) { r[c] += u * (va[c][i] - o); m[c] += x * ph[c][i]; }
            }
        }
        t->sp = mark;
        return;
    }
}

/* ------------------------------------------------------------------------------------------------ dealing a game */
static St sit(T *t, Game g, int tr) { /* the seats, and the pot as the first of them to be solved finds it */
    int n = players(g), b = 2 + O.strad;
    t->n = n; t->k = g.k; t->tr = tr;
    if (n == 2) { t->pidx[0] = 1; t->pidx[1] = 0; } else for (int p = 0; p < n; p++) t->pidx[p] = p >= n - b ? p - (n - b) : p + b;
    for (int p = 0; p < n; p++) t->ord[(int)t->pidx[p]] = p;
    St s; memset(&s, 0, sizeof s);
    s.cur = 1; s.raiser = s.pagg = s.pf0 = -1; s.live = (1u << n) - 1; s.need = s.live & ~((1u << g.k) - 1); s.last = g.k - 1;
    if (O.open > 0) { s.cur = O.open; s.raiser = s.pf0 = 0; s.level = 1; }
    for (int p = 0; p < n; p++) {
        s.inv[p] = p < g.k ? s.cur : posted(n, p); s.pot += s.inv[p];
        if (p < g.k && !(s.level && !p)) s.limped |= 1u << p;
    }
    if (s.level) s.called = s.limped;
    s.spot = s.pot;
    return s;
}

static void deal_and_walk(T *t, int gi, int tr) {
    Game g = GM[gi];
    St s = sit(t, g, tr);
    int n = t->n;
    int hand[MAXP]; u64 used;
    for (;;) { /* the limpers' hands: from their ranges, the whole deal again on a shared card */
        used = 0; int ok = 1;
        for (int p = 0; p < g.k && ok; p++) {
            if (p == tr) continue;
            const float *w = pool(g, p); int h;
            do h = below(&t->r, NH); while (unif(&t->r) >= w[h]);
            if (used & HM[h]) ok = 0;
            used |= HM[h]; hand[p] = h;
        }
        if (ok) break;
    }
    for (int p = g.k; p < n; p++) if (p != tr) { int h; do h = below(&t->r, NH); while (used & HM[h]); used |= HM[h]; hand[p] = h; }
    int bi, pm; u64 bm;
    do {
        bi = below(&t->r, NB); pm = below(&t->r, 24); bm = 0;
        for (int i = 0; i < 5; i++) bm |= 1ull << CPERM[pm][BD[bi].b[i]];
    } while (bm & used);
    /* HPERM[pm] takes a dealt hand to the pool board's suits */
    const Cell *cell = CELL + (size_t)bi * NH;
    const u16 *hp = HPERM[pm];
    for (int p = 0; p < n; p++) if (p != tr) {
        const Cell *c = cell + hp[hand[p]];
        t->obk[p][0] = CLS[hand[p]]; t->obk[p][1] = c->f; t->obk[p][2] = c->t; t->obk[p][3] = c->r; t->orank[p] = c->v;
    }
    used |= bm;
    int tx[4] = {0, texture(BD[bi].b, 3) * KPT, texture(BD[bi].b, 4) * KPT, rtexture(BD[bi].b) * RQ};
    for (int i = 0; i < 4; i++) { t->b0[i] = tx[i]; t->b1[i] = tx[i] + (i == 0 ? 169 : i == 3 ? RQ : KPT); }
    const float *w = tr < g.k ? pool(g, tr) : 0;
    int N = 0;
    for (int h = 0; h < NH; h++) {
        if (HM[h] & used) continue;
        float x = w ? w[h] : 1;
        if (x <= 0) continue;
        const Cell *c = cell + hp[h];
        t->hb[0][N] = CLS[h]; t->hb[1][N] = c->f; t->hb[2][N] = c->t; t->hb[3][N] = c->r; t->hr[N] = c->v; t->w[N++] = x;
    }
    if (!N) return;
    t->N = N; t->sp = 0;
    t->dev = 0; t->xp = !t->eval && unif(&t->r) < O.explore; /* an evaluation meets only the ranges real play brings */
    float *reach = grab(t), *out = grab(t);
    for (int i = 0; i < N; i++) reach[i] = 1;
    walk(t, &s, reach, out);
    float most = (n + 1) * O.stack; /* nobody wins more than the table holds */
    for (int i = 0; i < N; i++) if (!(out[i] < most && out[i] > -O.stack - 1)) { fprintf(stderr, "BROKEN: a hand worth %g\n", out[i]); exit(3); }
    if (t->eval) {
        double x = 0, y = 0;
        for (int i = 0; i < N; i++) { x += t->w[i] * out[i]; y += t->w[i]; }
        t->won[gi][tr] += x; t->wt[gi][tr] += y; t->sq[gi][tr] += x / y * (x / y); t->cnt[gi][tr]++;
    }
}

static T *TH; static atomic_long DONE; static long GOAL; static int EVAL, DISC_E; static atomic_uint DISC_I;

static void *train_worker(void *x) {
    T *t = x;
    t->eval = EVAL;
    for (;;) {
        long i = atomic_fetch_add(&DONE, 16);
        if (i >= GOAL) return 0;
        for (int q = 0; q < 16; q++) {
            int g = below(&t->r, NG);
            deal_and_walk(t, g, below(&t->r, players(GM[g])));
        }
    }
}
static void *disc_worker(void *x) {
    (void)x;
    float e = DISC_E, pos = powf(e, 1.5f) / (powf(e, 1.5f) + 1), neg = 0.5f, av = (e / (e + 1)) * (e / (e + 1));
    for (;;) {
        u32 i = atomic_fetch_add(&DISC_I, 4096);
        if (i >= SLOTS) return 0;
        for (u32 q = i; q < i + 4096; q++) {
            u64 k = SL[q].key; if (!k) continue;
            int nb = NBS[street_of(k)], na = pc(mask_of(k));
            float *R = SL[q].row, *A = R + nb * na;
            for (int j = 0; j < nb * na; j++) { R[j] *= R[j] > 0 ? pos : neg; A[j] *= av; }
        }
    }
}
static void par(void *(*f)(void *)) {
    pthread_t th[128];
    for (int i = 0; i < O.threads; i++) pthread_create(th + i, 0, f, TH + i);
    for (int i = 0; i < O.threads; i++) pthread_join(th[i], 0);
}

/* lines of 169 weights, class_of() order: a first limper, a later one; or, in a raised game, who raised early and late, then
 * a caller with 0 to 4 callers in before it */
static int load_ranges(const char *fn) {
    FILE *f = fopen(fn, "r"); if (!f) { perror(fn); return 1; }
    float a[7][169]; int m = O.open > 0 ? 7 : 2;
    for (int i = 0; i < m * 169; i++) if (fscanf(f, "%f", &a[i / 169][i % 169]) != 1) { fprintf(stderr, "bad ranges\n"); return 1; }
    fclose(f);
    for (int h = 0; h < NH; h++) {
        int c = CLS[h];
        if (m == 2) { LIMPW[h] = a[0][c]; OVERW[h] = a[1][c]; continue; }
        OPENW[0][h] = a[0][c]; OPENW[1][h] = (a[0][c] + a[1][c]) / 2; OPENW[2][h] = a[1][c];
        for (int i = 0; i < 5; i++) CALLW[i][h] = a[2 + i][c];
    }
    return 0;
}

static Clus CENT[2][NTEX]; /* the bucket file's cluster centres, flop and turn */

static int write_out(const char *fn, int post, u32 least) { /* preflop decisions visited `least` times or more */
    FILE *f = fopen(fn, "wb"); if (!f) { perror(fn); return 1; }
    u32 n = 0;
    for (u32 q = 0; q < SLOTS; q++) if ((SL[q].key & 1) && SL[q].n >= least) n++;
    u32 hd[4] = {0x4C4D5432, n, 0, 0}; float o[4] = {O.stack, O.rake, O.cap, 0};
    fwrite(hd, 4, 4, f); fwrite(o, 4, 4, f);
    for (u32 q = 0; q < SLOTS; q++) {
        u64 k = SL[q].key; if (!(k & 1) || SL[q].n < least) continue;
        int na = pc(k >> 24 & 31), m = 169 * na; float *R = SL[q].row, *A = R + m;
        u32 v = SL[q].n, z = na;
        fwrite(&k, 8, 1, f); fwrite(&v, 4, 1, f); fwrite(&z, 4, 1, f);
        fwrite(A, 4, m, f);                                   /* average strategy weights */
        fwrite(A + m, 4, 3 * m, f);                           /* EV sum, EV square sum, EV weight */
    }
    if (post) { /* the decisions after the flop with `post` players in or more, a bucket a line: how much it came (10 log2), its
                 * mix in 255ths, each action's value over folding now in 500ths of the pot, and its error in 100ths of it */
        char g[4096]; snprintf(g, sizeof g, "%s.post", fn); FILE *h = fopen(g, "wb"); if (!h) return 1;
        u32 c = 0;
        #define KEPT(k, q) ((k) && !((k) & 1) && valued(k) && SL[q].n >= 200)
        for (u32 q = 0; q < SLOTS; q++) if (KEPT(SL[q].key, q)) c++;
        u32 hp[4] = {0x4C4D5136, c, KPT, NTEX};
        fwrite(hp, 4, 4, h); fwrite(o, 4, 4, h); fwrite(CENT, sizeof CENT, 1, h);
        for (u32 q = 0; q < SLOTS; q++) {
            u64 k = SL[q].key; if (!KEPT(k, q)) continue;
            int na = pc(mask_of(k)), nb = NBS[street_of(k)], m = nb * na; u32 v = SL[q].n, z = na;
            u8 out[NBMAX * (MAXA + 1)], err[NBMAX * MAXA]; int16_t ev[NBMAX * MAXA];
            const float *A = SL[q].row + m, *E = A + m, *E2 = E + m, *W = E2 + m;
            for (int i = 0; i < nb; i++) {
                float t = 0; for (int j = 0; j < na; j++) t += A[i * na + j];
                float w = 10 * log2f(1 + t); out[i] = w > 255 ? 255 : w;
                for (int j = 0; j < na; j++) {
                    int a = i * na + j; float n = W[a] > 0 ? W[a] : 1, x = E[a] / n, var = E2[a] / n - x * x;
                    out[nb + a] = t > 0 ? 255 * A[a] / t + 0.5f : 255.0f / na;
                    x *= 500; ev[a] = W[a] <= 0 ? -32768 : x > 32000 ? 32000 : x < -32000 ? -32000 : lrintf(x);
                    /* (about ten hands of a deal share a bucket, and what the others hold) */
                    float se = 100 * sqrtf((var > 0 ? var : 0) / (1 + n / 10)); err[a] = W[a] <= 0 || se > 255 ? 255 : se;
                }
            }
            fwrite(&k, 8, 1, h); fwrite(&v, 4, 1, h); fwrite(&z, 4, 1, h); fwrite(out, 1, nb * (na + 1), h); fwrite(ev, 2, m, h); fwrite(err, 1, m, h);
        }
        if (fclose(h)) return 1;
    }
    return fclose(f) != 0;
}

/* every row as it stands, to go on from without solving again */
static int dump(const char *fn) {
    FILE *f = fopen(fn, "wb"); if (!f) { perror(fn); return 1; }
    u32 n = atomic_load(&NROWS); fwrite(&n, 4, 1, f);
    for (u32 q = 0; q < SLOTS; q++) if (SL[q].key) {
        u64 k = SL[q].key; u32 v = SL[q].n;
        fwrite(&k, 8, 1, f); fwrite(&v, 4, 1, f); fwrite(SL[q].row, 4, (size_t)2 * NBS[street_of(k)] * pc(mask_of(k)), f);
    }
    return fclose(f) != 0;
}
static int undump(const char *fn) {
    FILE *f = fopen(fn, "rb"); u32 n, v; u64 k; Slot *sl; if (!f || fread(&n, 4, 1, f) != 1) { perror(fn); return 1; }
    while (n--) {
        if (fread(&k, 8, 1, f) != 1 || fread(&v, 4, 1, f) != 1) return 1;
        size_t m = (size_t)2 * NBS[street_of(k)] * pc(mask_of(k));
        if (fread(row_of(k, NBS[street_of(k)], pc(mask_of(k)), &TH[0].ar, &sl), 4, m, f) != m) return 1;
        sl->n = v;
    }
    fclose(f); return 0;
}

/* ------------------------------------------------------------------------------------- spots to set other play against
 * Decisions with O.post players in or more that the solved play comes to, on boards of their own rather than the pool's,
 * and what each action is worth there to the hand held: over folding now, bb, the others holding what the line says they
 * do and everyone playing on as solved. Also worth: the betting rules' sizes, so that their choice can be priced. */
typedef struct { St s; int p, c, na; Acts a; const float *A; } Step;
typedef struct { u16 b[4][NH], v[NH]; } Bk; /* a board's buckets a street, and showdown ranks */
static int SPOTS, TRIES = 24000, RUNS = 120; static atomic_int MADE; static FILE *SF; static pthread_mutex_t SFM = PTHREAD_MUTEX_INITIALIZER;

static void bk_street(Bk *k, const u8 *bd, int n) { /* the buckets of the street with n cards out */
    float hs[NH]; u8 b[5]; memcpy(b, bd, n);
    if (n == 5) {
        river_hs(b, hs, k->v); int tr = rtexture(b);
        for (int h = 0; h < NH; h++) k->b[3][h] = hs[h] < 0 ? 0 : tr * RQ + rstep(hs[h]);
        return;
    }
    static __thread float f[NH * NF]; u16 cnt[NH] = {0}; memset(f, 0, sizeof f);
    u64 m = 0; for (int i = 0; i < n; i++) m |= 1ull << b[i];
    for (int t = 0; t < 52; t++) {
        if (m >> t & 1) continue;
        if (n == 4) { b[4] = t; river_hs(b, hs, 0); addf(hs, f, cnt); continue; }
        for (int r = t + 1; r < 52; r++) if (!(m >> r & 1)) { b[3] = t; b[4] = r; river_hs(b, hs, 0); addf(hs, f, cnt); }
    }
    int tx = texture(b, n);
    for (int h = 0; h < NH; h++) {
        if (!cnt[h]) { k->b[n - 2][h] = 0; continue; }
        for (int d = 0; d < NF; d++) f[h * NF + d] /= cnt[h];
        k->b[n - 2][h] = tx * KPT + nearest(&CENT[n - 3][tx], f + h * NF);
    }
}

static void *spot_worker(void *x) {
    T *t = x; Bk *bk = malloc(sizeof *bk); Step *st = malloc(200 * sizeof *st);
    t->eval = t->quiet = 1; t->xp = t->dev = 0;
    for (int h = 0; h < NH; h++) bk->b[0][h] = CLS[h];
    while (atomic_load(&MADE) < SPOTS) {
        Game g = GM[below(&t->r, NG)]; int n = players(g);
        if (n < O.post || n > 9) continue;
        St s = sit(t, g, -1);
        int hand[MAXP]; u64 used = 0; u8 bd[5];
        for (int p = 0; p < n; p++) {
            int h; do { h = below(&t->r, NH); } while (used & HM[h] || (p < g.k && unif(&t->r) >= pool(g, p)[h]));
            used |= HM[h]; hand[p] = h;
        }
        for (int i = 0; i < 5; i++) { int c; do c = below(&t->r, 52); while (used >> c & 1); used |= 1ull << c; bd[i] = c; }
        int ns = 0, met = 0, at = -1, out = 0;
        while (pc(s.live) > 1 && ns < 200) {
            if (!s.need) {
                if (s.street == 3 || s.cur >= O.stack - 1e-4f || pc(s.live) < O.post) break;
                next_street(&s, s.live); out = s.street + 2; bk_street(bk, bd, out); continue;
            }
            int p = next_actor(t, &s); Step *e = st + ns; Slot *sl;
            if (s.street == 0) pre_acts(t, &s, p, &e->a); else post_acts(&s, p, &e->a);
            e->na = e->a.n; e->s = s; e->p = p; e->c = 0; e->A = 0;
            if (e->na > 1) {
                e->A = row_of(s.street == 0 ? pre_key(t, &s, p, e->a.mask) : post_key(t, &s, p, e->a.mask), NBS[s.street], e->na, &t->ar, &sl) + NBS[s.street] * e->na;
                float g4[MAXA], u = unif(&t->r); sigma(e->A + bk->b[s.street][hand[p]] * e->na, e->na, g4);
                while (e->c < e->na - 1 && (u -= g4[e->c]) >= 0) e->c++;
                if (s.street && pc(s.live) >= O.post && below(&t->r, ++met) == 0) at = ns;
            }
            apply(t, &s, p, e->a.code[e->c], e->a.to[e->c]); ns++;
        }
        if (at < 0) continue;
        /* everyone still in there: what the line leaves them */
        s = st[at].s; int hero = st[at].p, hh = hand[hero], nc = s.street + 2; Acts a = st[at].a;
        u64 dead = HM[hh]; for (int i = 0; i < nc; i++) dead |= 1ull << bd[i];
        static __thread float cdf[MAXP][NH];
        for (int q = 0; q < n; q++) if (q != hero && s.live >> q & 1) {
            float sum = 0;
            for (int h = 0; h < NH; h++) {
                float w = HM[h] & dead ? 0 : q < g.k ? pool(g, q)[h] : 1;
                for (int i = 0; i < at && w > 0; i++) if (st[i].p == q && st[i].A) { float g4[MAXA]; sigma(st[i].A + bk->b[st[i].s.street][h] * st[i].na, st[i].na, g4); w *= g4[st[i].c]; }
                cdf[q][h] = sum += w;
            }
        }
        /* the actions priced: the solve's, then the rules' (33% and 66% of the pot; facing a bet, 75% of the pot after a call) */
        int no = a.n; float to[8]; u8 code[8]; for (int i = 0; i < no; i++) { to[i] = a.to[i]; code[i] = a.code[i]; }
        for (int i = 0; i < 2 && s.cur < O.stack; i++) {
            float call = s.cur - s.inv[hero], by = s.level ? (i ? 0 : 0.75f * (s.pot + call)) : (i ? 0.66f : 0.33f) * s.pot;
            if (by <= 0) continue;
            float least = s.level ? s.cur - s.base : 1; if (by < least) by = least;
            to[no] = s.cur + by > O.stack ? O.stack : s.cur + by; code[no++] = RAISE;
        }
        double sum[8] = {0}, sq[8] = {0}; long got = 0; u8 rb[5]; memcpy(rb, bd, nc);
        t->tr = hero; t->N = 1; t->w[0] = 1; float one = 1, v;
        for (int r = 0; r < RUNS; r++) {
            u64 ru = dead; for (int i = nc; i < 5; i++) { int c; do c = below(&t->r, 52); while (ru >> c & 1); ru |= 1ull << c; rb[i] = c; }
            for (int i = nc + 1; i <= 5; i++) bk_street(bk, rb, i);
            if (nc == 5 && !r) bk_street(bk, rb, 5);
            for (int k = 0; k < 4; k++) { t->hb[k][0] = t->b0[k] = bk->b[k][hh]; t->b1[k] = t->b0[k] + 1; }
            t->hr[0] = bk->v[hh];
            for (int k = 0; k < TRIES / RUNS; k++) {
                u64 us = ru; int ok = 1;
                for (int q = 0; q < n && ok; q++) if (q != hero && s.live >> q & 1) {
                    float u = unif(&t->r) * cdf[q][NH - 1]; int lo = 0, hi = NH - 1;
                    while (lo < hi) { int mid = (lo + hi) / 2; if (cdf[q][mid] > u) hi = mid; else lo = mid + 1; }
                    if (us & HM[lo]) { ok = 0; break; }
                    us |= HM[lo]; for (int c = 0; c < 4; c++) t->obk[q][c] = bk->b[c][lo]; t->orank[q] = bk->v[lo];
                }
                if (!ok) continue;
                got++;
                for (int i = 0; i < no; i++) {
                    if (code[i] == FOLD) continue;
                    St z = s; t->sp = 0; apply(t, &z, hero, code[i], to[i]); walk(t, &z, &one, &v);
                    v += s.inv[hero]; sum[i] += v; sq[i] += (double)v * v;
                }
            }
        }
        if (got < TRIES / 20 || atomic_fetch_add(&MADE, 1) >= SPOTS) continue;
        float mix[MAXA]; sigma(st[at].A + bk->b[s.street][hh] * a.n, a.n, mix);
        static const char *CN[] = {"fold", "call", "raise", "raise", "raise"};
        #define CARD(c) "23456789TJQKA"[(c) >> 2], "cdhs"[(c) & 3]
        pthread_mutex_lock(&SFM);
        fprintf(SF, "{\"open\":%g,\"strad\":%d,\"k\":%d,\"j\":%d,\"stack\":%g,\"hero\":%d,\"hand\":\"%c%c%c%c\",\"board\":\"", O.open, O.strad, g.k, g.j, O.stack, hero, CARD(HC[hh][1]), CARD(HC[hh][0]));
        for (int i = 0; i < nc; i++) fprintf(SF, "%c%c", CARD(bd[i]));
        fprintf(SF, "\",\"in\":%d,\"pot\":%.3f,\"cur\":%.3f,\"put\":%.3f,\"base\":%.3f,\"line\":[", pc(s.live), s.pot, s.cur, s.inv[hero], s.base);
        for (int i = 0; i < at; i++) fprintf(SF, "%s[%d,%d,\"%s\",%.3f]", i ? "," : "", st[i].s.street, st[i].p, CN[st[i].a.code[st[i].c]], st[i].a.to[st[i].c]);
        t->k = g.k; fprintf(SF, "],\"n\":%ld,\"key\":%llu,\"bucket\":%d,\"acts\":[", got, (unsigned long long)post_key(t, &s, hero, a.mask), bk->b[s.street][hh]);
        for (int i = 0; i < no; i++) { double m = sum[i] / got; fprintf(SF, "%s[\"%s\",%.3f,%.4f,%.4f,%.3f]", i ? "," : "", CN[code[i]], to[i], m, sqrt(fmax(0, sq[i] / got - m * m) / got), i < a.n ? mix[i] : 0); }
        fprintf(SF, "]}\n");
        pthread_mutex_unlock(&SFM);
    }
    free(bk); free(st); return 0;
}

static void usage(void) {
    fprintf(stderr, "limped prep OUT BOARDS THREADS SEED | limped train BUCKETS OUT ranges=FILE stack= rake= cap= iters= epochs= eval=\n"
        "  open= (0: they limped; else the first of the seats already in raised to this and the others called) straddle= (1: a third blind)\n"
        "  threads= seed= nmin= nmax= (players in the game) kmin= (0: also with no limper) openlimp= (0 none, 1 SB, 2 all) only=k,j least= (visits to keep a decision)\n  post=n (also the decisions after the flop with n or more in)\n  spots=N (with post=: N of those, each action priced, in OUT.spots) dump=FILE load=FILE (the rows)\n");
}

int main(int argc, char **argv) {
    init_cards(); init_oppw();
    if (argc >= 6 && !strcmp(argv[1], "prep")) return prep(argv[2], atoi(argv[3]), atoi(argv[4]), strtoull(argv[5], 0, 10));
    if (argc < 4 || strcmp(argv[1], "train")) { usage(); return 2; }
    int ok_, oj = -1, least = 1; ok_ = -1; const char *ranges = 0, *to = 0, *from = 0;
    for (int i = 4; i < argc; i++) {
        char *e = strchr(argv[i], '='); if (!e) { usage(); return 2; }
        *e = 0; const char *k = argv[i], *v = e + 1;
        if (!strcmp(k, "stack")) O.stack = atof(v); else if (!strcmp(k, "rake")) O.rake = atof(v); else if (!strcmp(k, "cap")) O.cap = atof(v);
        else if (!strcmp(k, "iters")) O.iters = (long)atof(v); else if (!strcmp(k, "epochs")) O.epochs = atoi(v);
        else if (!strcmp(k, "eval")) O.evalit = (int)atof(v); else if (!strcmp(k, "threads")) O.threads = atoi(v);
        else if (!strcmp(k, "seed")) O.seed = strtoull(v, 0, 10); else if (!strcmp(k, "nmin")) O.nmin = atoi(v);
        else if (!strcmp(k, "nmax")) O.nmax = atoi(v); else if (!strcmp(k, "kmin")) O.kmin = atoi(v);
        else if (!strcmp(k, "openlimp")) O.openlimp = atoi(v); else if (!strcmp(k, "own")) O.own = atof(v);
        else if (!strcmp(k, "explore")) O.explore = atof(v); else if (!strcmp(k, "raiseby")) RAISE_BY = atof(v);
        else if (!strcmp(k, "open")) O.open = atof(v); else if (!strcmp(k, "straddle")) O.strad = atoi(v);
        else if (!strcmp(k, "bets")) sscanf(v, "%f,%f,%f,%f,%f,%f", BET1 + 1, BET2 + 1, BET1 + 2, BET2 + 2, BET1 + 3, BET2 + 3);
        else if (!strcmp(k, "only")) sscanf(v, "%d,%d", &ok_, &oj); else if (!strcmp(k, "ranges")) ranges = v;
        else if (!strcmp(k, "post")) O.post = atoi(v); else if (!strcmp(k, "spots")) SPOTS = atoi(v);
        else if (!strcmp(k, "tries")) TRIES = atoi(v); else if (!strcmp(k, "dump")) to = v; else if (!strcmp(k, "load")) from = v; else if (!strcmp(k, "least")) least = atoi(v); else { fprintf(stderr, "unknown option %s\n", k); return 2; }
    }
    for (int h = 0; h < NH; h++) {
        LIMPW[h] = OVERW[h] = 1;
        for (int i = 0; i < 3; i++) OPENW[i][h] = 1;
        for (int i = 0; i < 5; i++) CALLW[i][h] = 1;
    }
    if (ranges && load_ranges(ranges)) return 1;
    if (O.open > 0 && O.kmin < 2) O.kmin = 2; /* (a raise and a call of it: a raise alone has solves of its own) */
    int most = 8 - O.strad;
    FILE *f = fopen(argv[2], "rb"); Head hd; if (!f) { perror(argv[2]); return 1; }
    if (fread(&hd, sizeof hd, 1, f) != 1 || hd.magic != 0x4C4D5031) { fprintf(stderr, "not a bucket file\n"); return 1; }
    NB = hd.n; if (fread(CENT, sizeof CENT, 1, f) != 1) return 1;
    BD = malloc(NB * sizeof(Board)); CELL = malloc((size_t)NB * NH * sizeof(Cell));
    if (fread(BD, sizeof(Board), NB, f) != (size_t)NB || fread(CELL, sizeof(Cell) * NH, NB, f) != (size_t)NB) { fprintf(stderr, "short bucket file\n"); return 1; }
    fclose(f);
    int np = 0;
    for (int a = 0; a < 4; a++) for (int b = 0; b < 4; b++) for (int c = 0; c < 4; c++) {
        if (a == b || a == c || b == c) continue;
        int pm[4] = {a, b, c, 6 - a - b - c}, iv[4]; for (int i = 0; i < 4; i++) iv[pm[i]] = i;
        for (int x = 0; x < 52; x++) CPERM[np][x] = (x & ~3) | pm[x & 3];                                   /* pool suit to dealt suit */
        for (int h = 0; h < NH; h++) HPERM[np][h] = HID[(HC[h][0] & ~3) | iv[HC[h][0] & 3]][(HC[h][1] & ~3) | iv[HC[h][1] & 3]];
        np++;
    }
    if (ok_ >= 0) { GM[NG].k = ok_; GM[NG++].j = oj; }
    else for (int k = O.kmin; k <= most; k++) for (int j = 0; k + j <= most; j++) {
        Game g = {k, j};
        if (players(g) >= O.nmin && players(g) <= O.nmax) GM[NG++] = g;
    }
    SL = calloc(SLOTS, sizeof(Slot)); TH = calloc(O.threads, sizeof(T));
    for (int i = 0; i < O.threads; i++) { seed(&TH[i].r, O.seed * 1000003 + i); TH[i].stk = malloc(sizeof(float) * (NH + 2) * 600); }
    double t0 = now();
    long per = O.iters / O.epochs;
    if (from && undump(from)) { fprintf(stderr, "can't read %s\n", from); return 1; }
    for (int e = 1; !from && e <= O.epochs; e++) {
        atomic_store(&DONE, 0); GOAL = per; EVAL = 0; par(train_worker);
        if (e < O.epochs) { DISC_E = e; atomic_store(&DISC_I, 0); par(disc_worker); }
        if (e % 10 == 0 || e <= 2 || e == O.epochs) {
            double nd = 0; for (int i = 0; i < O.threads; i++) nd += TH[i].nodes;
            fprintf(stderr, "epoch %d/%d %.0fs %ld traversals %.3g nodes %lu rows %.2f GB\n", e, O.epochs, now() - t0, per * e, nd, atomic_load(&NROWS), atomic_load(&NBYTES) / 1e9);
        }
    }
    if (to && dump(to)) return 1;
    atomic_store(&DONE, 0); GOAL = O.evalit; EVAL = 1; par(train_worker);
    fprintf(stderr, "evaluated %d traversals, %.0fs in all\n", O.evalit, now() - t0);
    /* the seats' winnings add up to minus the rake; anything else is a broken strategy, and isn't written */
    int broken = 0; double hi = -1e9, lo = 1e9;
    for (int g = 0; g < NG; g++) {
        double sum = 0, var = 0;
        for (int p = 0; p < players(GM[g]); p++) {
            double a = 0, b = 0, c = 0, m = 0;
            for (int i = 0; i < O.threads; i++) { a += TH[i].won[g][p]; b += TH[i].wt[g][p]; c += TH[i].sq[g][p]; m += TH[i].cnt[g][p]; }
            sum += a / b; var += c / m / m;
        }
        double tol = 0.05 + 4 * sqrt(var);
        if (sum > tol || sum < -O.cap - tol) { fprintf(stderr, "BROKEN: %d in, %d seats behind win %.3f together, give or take %.3f\n", GM[g].k, GM[g].j, sum, sqrt(var)); broken = 1; }
        if (sum > hi) hi = sum;
        if (sum < lo) lo = sum;
    }
    fprintf(stderr, "the seats of a game win %.3f to %.3f together (0 to minus the rake)\n", lo, hi);
    if (broken) return 3;
    if (write_out(argv[3], O.post, least)) return 1;
    if (SPOTS && O.post) {
        char g[4096]; snprintf(g, sizeof g, "%s.spots", argv[3]); if (!(SF = fopen(g, "w"))) { perror(g); return 1; }
        double t1 = now(); par(spot_worker); fclose(SF); fprintf(stderr, "%d spots priced, %.0fs\n", SPOTS, now() - t1);
    }
    return 0;
}

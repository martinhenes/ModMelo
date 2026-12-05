/* Test tool: raw s16le PCM -> .qoa.  usage: mkqoa in.raw out.qoa rate channels */
#include <stdio.h>
#include <stdlib.h>
#define QOA_IMPLEMENTATION
#include "qoa.h"
int main(int argc, char **argv) {
  if (argc < 5) { fprintf(stderr, "usage: mkqoa in.raw out.qoa rate channels\n"); return 1; }
  FILE *f = fopen(argv[1], "rb"); if (!f) return 1;
  fseek(f, 0, SEEK_END); long n = ftell(f); fseek(f, 0, SEEK_SET);
  short *pcm = malloc(n); fread(pcm, 1, n, f); fclose(f);
  qoa_desc d = { .channels = atoi(argv[4]), .samplerate = atoi(argv[3]) };
  d.samples = n / 2 / d.channels;
  unsigned int len; void *enc = qoa_encode(pcm, &d, &len);
  if (!enc) return 1;
  f = fopen(argv[2], "wb"); fwrite(enc, 1, len, f); fclose(f);
  return 0;
}

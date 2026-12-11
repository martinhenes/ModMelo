/* LH5 depacking for VTX files: StSound's CLzhDepacker (BSD) behind a C function.
   Plain malloc (no C++ runtime): the depacker is plain data and sets itself up in LzUnpack. */
#include <stdint.h>
#include <stdlib.h>
#include <string.h>
#include "LZH/LZH.H"

extern "C" int lzh_unpack(const uint8_t *src, int src_size, uint8_t *dst, int dst_size) {
  CLzhDepacker *d = (CLzhDepacker *)calloc(1, sizeof(CLzhDepacker));   /* ~30 KB of tables */
  if (!d) return -1;
  bool ok = d->LzUnpack((void *)src, src_size, dst, dst_size);
  free(d);
  return ok ? 0 : -1;
}

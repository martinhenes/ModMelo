// Ogg pages -> the output buffer
#include <ogg/ogg.h>
static int ogg_pages(ogg_stream_state *os, int flush) {
  ogg_page og;
  while (flush ? ogg_stream_flush(os, &og) : ogg_stream_pageout(os, &og)) {
    if (out_write(og.header, og.header_len) || out_write(og.body, og.body_len)) return -1;
  }
  return 0;
}

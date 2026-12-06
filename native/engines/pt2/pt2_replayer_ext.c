/* pt2_replayer.c unchanged, plus read access to the replayer's own position (its file-static
   modPos / modPattern), which the GUI normally mirrors into song->currPos only when it draws. */
#include "pt2_replayer.c"

int32_t pt2ReplayerPos(void) { return modPos; }
int32_t pt2ReplayerPattern(void) { return modPattern; }

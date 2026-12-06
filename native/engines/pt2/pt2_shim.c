/* What pt2-clone's playback core uses from the rest of the tracker (GUI, scopes, timer):
   the current song and empty stand-ins. */
#include <stdint.h>
#include <stdbool.h>
#include "pt2_header.h"
#include "pt2_structs.h"

module_t *song = NULL;
#include "pt2_hpc.h"
hpcFreq_t hpcFreq;

void resetChSyncQueue(void) {}
#include "pt2_config.h"

config_t config; // set up by pt2Defaults()

void displayErrorMsg(const char *msg) { (void)msg; }
void statusOutOfMemory(void) {}
void fillSampleRedoBuffer(int8_t sample) { (void)sample; }

// GUI: mouse pointer, position editor, sample editor
void pointerSetModeThreadSafe(uint8_t pointerMode, bool carry) { (void)pointerMode; (void)carry; }
void posEdClearNames(void) {}
void updateCurrSample(void) {}
void updateSamplePos(void) {}

// Scopes / visuals sync
void setSyncTickTimeLen(uint32_t timeLenInt, uint64_t timeLenFrac) { (void)timeLenInt; (void)timeLenFrac; }
void setVisualsDMACON(uint16_t bits) { (void)bits; }
void setVisualsDataPtr(int32_t ch, const int8_t *src) { (void)ch; (void)src; }
void setVisualsLength(int32_t ch, uint16_t len) { (void)ch; (void)len; }
void setVisualsPeriod(int32_t ch, uint16_t period) { (void)ch; (void)period; }
void setVisualsVolume(int32_t ch, uint16_t vol) { (void)ch; (void)vol; }

// The tracker's defaults (pt2_config.c loadConfig()), which its protracker.ini would change
void pt2Defaults(void)
{
	config.amigaModel = MODEL_A1200;
	config.stereoSeparation = 20;
	config.enableE8xEffect = false;
	config.modDot = false;
	config.compoMode = false;
	config.keepEditModeAfterStepPlay = false;
	config.maxSampleLength = 65534;
	config.soundFrequency = 48000;
	config.soundBufferSize = 1024;
	config.mod2WavOutputFreq = 48000;
}
void calcAudioLatencyVars(int32_t audioBufferSize, int32_t audioFreq) { (void)audioBufferSize; (void)audioFreq; }

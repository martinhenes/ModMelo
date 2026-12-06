/* Stand-in for <SDL2/SDL.h>: pt2-clone's playback core only needs a few SDL types and
   calls that are meaningless here (no window, no audio device: the app mixes itself). */
#pragma once
#include <stdint.h>
#include <stdlib.h>
#include <string.h>
#include <stdio.h>
#include <stdbool.h>
#include <math.h>
typedef int SDL_Scancode;
typedef int SDL_Keycode;
typedef uint32_t SDL_AudioDeviceID;
typedef struct SDL_Window SDL_Window;
typedef struct SDL_Renderer SDL_Renderer;
typedef struct SDL_Texture SDL_Texture;
typedef struct SDL_Thread SDL_Thread;
typedef struct SDL_Cursor SDL_Cursor;
typedef struct SDL_Rect { int x, y, w, h; } SDL_Rect;
#define SDL_MESSAGEBOX_ERROR 0
#define SDL_LockAudioDevice(dev) ((void)(dev))
#define SDL_UnlockAudioDevice(dev) ((void)(dev))
#define SDL_ShowSimpleMessageBox(flags, title, msg, win) ((void)(msg))
#define SDL_SetWindowTitle(win, title) ((void)(title))
#define SDL_Delay(ms) ((void)(ms))
/* pt2_audio.c's setupAudio() opens an SDL audio device; ModMelo never calls it */
typedef uint8_t Uint8;
typedef void (*SDL_AudioCallback)(void *userdata, Uint8 *stream, int len);
typedef struct SDL_AudioSpec { int freq; uint16_t format; uint8_t channels; uint16_t samples; SDL_AudioCallback callback; void *userdata; } SDL_AudioSpec;
#define AUDIO_S16 0x8010
#define SDL_AUDIO_ALLOW_FREQUENCY_CHANGE 1
/* "opens" by echoing the request, so setupAudio() allocates its mix buffers and sets up Paula */
#define SDL_OpenAudioDevice(name, cap, want, have, flags) (*(have) = *(want), (SDL_AudioDeviceID)1)
#define SDL_PauseAudioDevice(dev, on) ((void)(dev))
#define SDL_CloseAudioDevice(dev) ((void)(dev))
#define SDL_GetError() ""

/*
 * Synchronous stand-in for pthread_create/pthread_join (no real threads).
 *
 * libresidfp's FilterModelConfig6581 builds its lookup tables in six
 * std::thread workers. Without -pthread Emscripten's stubs make
 * pthread_create fail, so std::thread would throw. These strong definitions
 * override the weak stubs and simply run the thread function to completion
 * inside pthread_create; pthread_join then returns its result.
 */
#include <errno.h>
#include <pthread.h>
#include <stdint.h>
#include <stdlib.h>

struct sync_thread { void *result; };

int pthread_create(pthread_t *thread, const pthread_attr_t *attr,
                   void *(*start_routine)(void *), void *arg) {
  (void)attr;
  struct sync_thread *t = malloc(sizeof *t);
  if (!t) return EAGAIN;
  t->result = start_routine(arg);
  *thread = (pthread_t)t;
  return 0;
}

int pthread_join(pthread_t thread, void **retval) {
  struct sync_thread *t = (struct sync_thread *)thread;
  if (!t) return EINVAL;
  if (retval) *retval = t->result;
  free(t);
  return 0;
}

int pthread_detach(pthread_t thread) {
  free((struct sync_thread *)thread);
  return 0;
}

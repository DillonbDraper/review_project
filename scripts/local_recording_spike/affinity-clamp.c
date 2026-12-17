// Linux benchmark-only interposer. Keep browser affinity requests inside the
// inherited taskset budget, while allowing codecs to set thread affinity.
#define _GNU_SOURCE
#include <dlfcn.h>
#include <errno.h>
#include <pthread.h>
#include <sched.h>
#include <stddef.h>
#include <stdio.h>
#include <stdlib.h>
#include <sys/syscall.h>
#include <unistd.h>
static cpu_set_t allowed;
static int enabled;
static int (*real_pthread_affinity)(pthread_t, size_t, const cpu_set_t *);
__attribute__((constructor)) static void initialize(void) {
  const char *value = getenv("RECORDING_AFFINITY_CPUS");
  int first, last;
  if (!value || sscanf(value, "%d-%d", &first, &last) != 2 || first < 0 || last < first || last >= CPU_SETSIZE) return;
  CPU_ZERO(&allowed);
  for (int cpu = first; cpu <= last; cpu++) CPU_SET(cpu, &allowed);
  real_pthread_affinity = dlsym(RTLD_NEXT, "pthread_setaffinity_np");
  enabled = 1;
}
static cpu_set_t clamp(size_t size, const cpu_set_t *requested) {
  cpu_set_t result;
  CPU_ZERO(&result);
  for (int cpu = 0; cpu < CPU_SETSIZE; cpu++) {
    if ((size_t)cpu / 8 >= size) break;
    if (CPU_ISSET(cpu, &allowed) && CPU_ISSET_S(cpu, size, requested)) CPU_SET(cpu, &result);
  }
  // A codec may select a CPU absent from the simulated machine. Let the kernel
  // choose within its actual benchmark mask instead of making decoding fail.
  if (!CPU_COUNT(&result)) result = allowed;
  return result;
}
int sched_setaffinity(pid_t pid, size_t size, const cpu_set_t *requested) {
  if (!enabled) return syscall(SYS_sched_setaffinity, pid, size, requested);
  cpu_set_t result = clamp(size, requested);
  return syscall(SYS_sched_setaffinity, pid, sizeof(result), &result);
}
int pthread_setaffinity_np(pthread_t thread, size_t size, const cpu_set_t *requested) {
  if (!real_pthread_affinity) real_pthread_affinity = dlsym(RTLD_NEXT, "pthread_setaffinity_np");
  if (!real_pthread_affinity) return ENOSYS;
  if (!enabled) return real_pthread_affinity(thread, size, requested);
  cpu_set_t result = clamp(size, requested);
  return real_pthread_affinity(thread, sizeof(result), &result);
}

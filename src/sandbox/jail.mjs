// The product runs one level deeper than whatever drives it. Inside its jail the check, the harness, the
// result channel and the front-door socket do not exist, and no process but its own is visible.
// SIGTERM is ignored by the wrappers and restored for the product, so that it can shut down gracefully.
import { mkdirSync } from 'node:fs'
/** The owner's shell keeps its tools and package cache, but cannot see or replace the sockets that the host dials. */
export const screen = (argv) => [
  '/usr/bin/bwrap',
  [
    '--unshare-user',
    '--unshare-pid',
    '--die-with-parent',
    '--bind',
    '/',
    '/',
    '--dev',
    '/dev',
    '--proc',
    '/proc',
    '--tmpfs',
    '/run',
    '--',
    ...argv,
  ],
]
/** `from`: a directory that the command finds at /work instead of what is there. */
export function jail(command, from) {
  mkdirSync('/scratch', { recursive: true })
  return [
    '/usr/bin/env',
    [
      '--ignore-signal=TERM',
      '/usr/bin/bwrap',
      '--unshare-user',
      '--unshare-pid',
      '--unshare-ipc',
      '--unshare-uts',
      '--die-with-parent',
      '--bind',
      '/',
      '/',
      '--dev',
      '/dev',
      '--proc',
      '/proc',
      '--tmpfs',
      '/opt/factory',
      '--tmpfs',
      '/out',
      '--tmpfs',
      '/run',
      '--bind',
      '/scratch',
      '/tmp',
      '--tmpfs',
      '/home/dev',
      ...(from ? ['--bind', from, '/work', '--chdir', '/work'] : []),
      '--',
      '/usr/bin/env',
      '--default-signal=TERM',
      '/usr/bin/bash',
      '-c',
      command,
    ],
  ]
}

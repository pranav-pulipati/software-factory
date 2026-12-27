import { useState } from 'react'

const read = (at: string) => sessionStorage.getItem(at) ?? ''
/** What somebody is writing, kept until it is sent: going to another page and back loses nothing. It ends with the window, and never moves from one name to another. */
export function useKept(name: string): [string, (text: string) => void] {
  const at = `writing ${name}`,
    [now, setNow] = useState({ at, text: read(at) })
  return [
    now.at === at ? now.text : read(at),
    (text) => {
      setNow({ at, text })
      if (text) sessionStorage.setItem(at, text)
      else sessionStorage.removeItem(at)
    },
  ]
}

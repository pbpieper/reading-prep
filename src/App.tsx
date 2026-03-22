import { useState, useEffect, useRef, useCallback, useMemo, type CSSProperties } from 'react'
import { motion, AnimatePresence } from 'framer-motion'

// ─── Types ───────────────────────────────────────────────────────────────────

interface WordEntry {
  word: string
  lower: string
  frequency: number
  translation: string
  known: boolean
}

interface Session {
  id: string
  title: string
  language: string
  nativeLang: string
  date: string
  totalWords: number
  knownCount: number
  unknownWords: WordEntry[]
  text: string
}

type AppState = 'input' | 'analysis'
type InputTab = 'paste' | 'upload'

// ─── Constants ───────────────────────────────────────────────────────────────

const LANGUAGES = [
  'Spanish', 'French', 'German', 'Italian', 'Portuguese',
  'Arabic', 'Japanese', 'Korean', 'Chinese', 'Russian',
  'Dutch', 'Swedish', 'Turkish', 'Hindi', 'English',
] as const

const RTL_LANGUAGES = new Set(['Arabic', 'Hebrew'])

const STORAGE_KEYS = {
  knownWords: 'reading-prep-known-words',
  sessions: 'reading-prep-sessions',
  targetLang: 'reading-prep-target-lang',
  nativeLang: 'reading-prep-native-lang',
} as const

// ─── Helpers ─────────────────────────────────────────────────────────────────

function loadKnownWords(lang: string): Set<string> {
  try {
    const data = localStorage.getItem(STORAGE_KEYS.knownWords)
    if (!data) return new Set()
    const all = JSON.parse(data) as Record<string, string[]>
    return new Set(all[lang] ?? [])
  } catch {
    return new Set()
  }
}

function saveKnownWords(lang: string, words: Set<string>) {
  try {
    const data = localStorage.getItem(STORAGE_KEYS.knownWords)
    const all = data ? (JSON.parse(data) as Record<string, string[]>) : {}
    all[lang] = [...words]
    localStorage.setItem(STORAGE_KEYS.knownWords, JSON.stringify(all))
  } catch { /* ignore */ }
}

function loadSessions(): Session[] {
  try {
    const data = localStorage.getItem(STORAGE_KEYS.sessions)
    return data ? JSON.parse(data) : []
  } catch {
    return []
  }
}

function saveSessions(sessions: Session[]) {
  try {
    localStorage.setItem(STORAGE_KEYS.sessions, JSON.stringify(sessions))
  } catch { /* ignore */ }
}

function loadPref(key: string, fallback: string): string {
  try {
    return localStorage.getItem(key) ?? fallback
  } catch {
    return fallback
  }
}

function tokenize(text: string): Map<string, number> {
  const freq = new Map<string, number>()
  // Match word characters including unicode letters, hyphens, apostrophes
  const words = text.match(/[\p{L}\p{M}'-]+/gu) ?? []
  for (const raw of words) {
    const w = raw.toLowerCase()
    if (w.length < 1) continue
    freq.set(w, (freq.get(w) ?? 0) + 1)
  }
  return freq
}

function generateId(): string {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 6)
}

// ─── Styles ──────────────────────────────────────────────────────────────────

const s = {
  app: {
    maxWidth: 1100,
    margin: '0 auto',
    padding: '24px 20px 80px',
    minHeight: '100vh',
  } as CSSProperties,
  header: {
    textAlign: 'center',
    marginBottom: 40,
  } as CSSProperties,
  h1: {
    fontSize: 32,
    fontWeight: 700,
    letterSpacing: '-0.5px',
    marginBottom: 4,
  } as CSSProperties,
  tagline: {
    color: 'var(--text-muted)',
    fontSize: 15,
  } as CSSProperties,
  card: {
    background: 'var(--surface)',
    borderRadius: 'var(--radius-lg)',
    border: '1px solid var(--border)',
    padding: 24,
    marginBottom: 20,
  } as CSSProperties,
  row: {
    display: 'flex',
    gap: 12,
    alignItems: 'center',
    flexWrap: 'wrap' as const,
  } as CSSProperties,
  tabs: {
    display: 'flex',
    gap: 0,
    marginBottom: 16,
    borderRadius: 'var(--radius)',
    overflow: 'hidden',
    border: '1px solid var(--border)',
    width: 'fit-content',
  } as CSSProperties,
  tab: (active: boolean) => ({
    padding: '8px 20px',
    fontSize: 14,
    fontWeight: 500,
    background: active ? 'var(--accent)' : 'transparent',
    color: active ? '#fff' : 'var(--text-muted)',
    transition: 'all 0.15s',
  }) as CSSProperties,
  textarea: {
    width: '100%',
    minHeight: 200,
    fontSize: 15,
    lineHeight: 1.7,
    padding: 16,
    borderRadius: 'var(--radius)',
    background: 'var(--bg)',
    border: '1px solid var(--border)',
    color: 'var(--text)',
    resize: 'vertical' as const,
  } as CSSProperties,
  select: {
    padding: '8px 12px',
    fontSize: 14,
    borderRadius: 'var(--radius)',
    background: 'var(--surface)',
    border: '1px solid var(--border)',
    color: 'var(--text)',
    minWidth: 140,
  } as CSSProperties,
  label: {
    fontSize: 13,
    color: 'var(--text-muted)',
    fontWeight: 500,
  } as CSSProperties,
  btnPrimary: {
    padding: '12px 32px',
    fontSize: 15,
    fontWeight: 600,
    background: 'var(--accent)',
    color: '#fff',
    borderRadius: 'var(--radius)',
    transition: 'background 0.15s',
    marginTop: 16,
  } as CSSProperties,
  btnSecondary: {
    padding: '8px 16px',
    fontSize: 13,
    fontWeight: 500,
    background: 'var(--surface)',
    color: 'var(--text)',
    borderRadius: 'var(--radius)',
    border: '1px solid var(--border)',
    transition: 'all 0.15s',
  } as CSSProperties,
  btnSmall: {
    padding: '4px 10px',
    fontSize: 12,
    fontWeight: 500,
    borderRadius: 6,
    border: '1px solid var(--border)',
    transition: 'all 0.15s',
  } as CSSProperties,
  btnKnown: {
    padding: '4px 10px',
    fontSize: 12,
    fontWeight: 500,
    borderRadius: 6,
    background: 'var(--known-bg)',
    color: 'var(--known)',
    border: '1px solid transparent',
  } as CSSProperties,
  progressBar: {
    width: '100%',
    height: 8,
    background: 'var(--border)',
    borderRadius: 4,
    overflow: 'hidden',
  } as CSSProperties,
  columns: {
    display: 'grid',
    gridTemplateColumns: '1fr 400px',
    gap: 20,
    alignItems: 'start',
  } as CSSProperties,
  wordItem: {
    display: 'flex',
    alignItems: 'center',
    gap: 8,
    padding: '8px 12px',
    borderBottom: '1px solid var(--border)',
  } as CSSProperties,
  highlight: {
    backgroundColor: 'var(--unknown-bg)',
    color: 'var(--unknown)',
    padding: '1px 4px',
    borderRadius: 3,
    cursor: 'pointer',
    fontWeight: 500,
    transition: 'background 0.15s',
  } as CSSProperties,
  translationInput: {
    flex: 1,
    padding: '4px 8px',
    fontSize: 13,
    background: 'var(--bg)',
    border: '1px solid var(--border)',
    borderRadius: 6,
    color: 'var(--text)',
    minWidth: 0,
  } as CSSProperties,
  freq: {
    fontSize: 11,
    color: 'var(--text-muted)',
    fontWeight: 500,
    minWidth: 20,
    textAlign: 'center' as const,
  } as CSSProperties,
  sessionItem: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
    padding: '12px 16px',
    borderBottom: '1px solid var(--border)',
    cursor: 'pointer',
    transition: 'background 0.15s',
  } as CSSProperties,
  textDisplay: {
    lineHeight: 1.9,
    fontSize: 16,
    padding: 20,
    background: 'var(--bg)',
    borderRadius: 'var(--radius)',
    border: '1px solid var(--border)',
    maxHeight: 600,
    overflowY: 'auto' as const,
  } as CSSProperties,
  panelHeader: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 12,
  } as CSSProperties,
  wordList: {
    maxHeight: 500,
    overflowY: 'auto' as const,
    borderRadius: 'var(--radius)',
    border: '1px solid var(--border)',
  } as CSSProperties,
  toolbar: {
    display: 'flex',
    gap: 8,
    flexWrap: 'wrap' as const,
    marginTop: 12,
  } as CSSProperties,
  outputTable: {
    width: '100%',
    borderCollapse: 'collapse' as const,
    fontSize: 14,
  } as CSSProperties,
  th: {
    textAlign: 'left' as const,
    padding: '10px 12px',
    borderBottom: '2px solid var(--border)',
    fontSize: 12,
    fontWeight: 600,
    color: 'var(--text-muted)',
    textTransform: 'uppercase' as const,
    letterSpacing: '0.5px',
  } as CSSProperties,
  td: {
    padding: '8px 12px',
    borderBottom: '1px solid var(--border)',
  } as CSSProperties,
  fileInput: {
    padding: '40px 20px',
    border: '2px dashed var(--border)',
    borderRadius: 'var(--radius-lg)',
    textAlign: 'center' as const,
    color: 'var(--text-muted)',
    cursor: 'pointer',
    transition: 'border-color 0.15s',
  } as CSSProperties,
  mobileColumns: `
    @media (max-width: 768px) {
      .analysis-columns {
        grid-template-columns: 1fr !important;
      }
    }
  `,
}

// ─── App ─────────────────────────────────────────────────────────────────────

export default function App() {
  // State
  const [appState, setAppState] = useState<AppState>('input')
  const [inputTab, setInputTab] = useState<InputTab>('paste')
  const [text, setText] = useState('')
  const [targetLang, setTargetLang] = useState(() => loadPref(STORAGE_KEYS.targetLang, 'Spanish'))
  const [nativeLang, setNativeLang] = useState(() => loadPref(STORAGE_KEYS.nativeLang, 'English'))
  const [sessions, setSessions] = useState<Session[]>(() => loadSessions())
  const [knownWords, setKnownWords] = useState<Set<string>>(() => loadKnownWords(targetLang))
  const [wordEntries, setWordEntries] = useState<WordEntry[]>([])
  const [analysisText, setAnalysisText] = useState('')

  const wordPanelRef = useRef<HTMLDivElement>(null)
  const wordRefs = useRef<Record<string, HTMLDivElement | null>>({})
  const translationRefs = useRef<Record<string, HTMLInputElement | null>>({})
  const fileInputRef = useRef<HTMLInputElement>(null)

  // Persist preferences
  useEffect(() => {
    localStorage.setItem(STORAGE_KEYS.targetLang, targetLang)
    setKnownWords(loadKnownWords(targetLang))
  }, [targetLang])

  useEffect(() => {
    localStorage.setItem(STORAGE_KEYS.nativeLang, nativeLang)
  }, [nativeLang])

  // ─── Analysis logic ──────────────────────────────────────────────────────

  const analyze = useCallback(() => {
    if (!text.trim()) return

    const freq = tokenize(text)
    const known = loadKnownWords(targetLang)
    setKnownWords(known)

    const entries: WordEntry[] = []
    for (const [word, count] of freq) {
      entries.push({
        word,
        lower: word,
        frequency: count,
        translation: '',
        known: known.has(word),
      })
    }

    entries.sort((a, b) => {
      if (a.known !== b.known) return a.known ? 1 : -1
      return b.frequency - a.frequency
    })

    setWordEntries(entries)
    setAnalysisText(text)
    setAppState('analysis')
  }, [text, targetLang])

  // ─── Derived values ──────────────────────────────────────────────────────

  const unknownEntries = useMemo(
    () => wordEntries.filter(e => !e.known),
    [wordEntries]
  )

  const knownEntries = useMemo(
    () => wordEntries.filter(e => e.known),
    [wordEntries]
  )

  const totalUnique = wordEntries.length
  const knownCount = knownEntries.length
  const comprehension = totalUnique > 0 ? Math.round((knownCount / totalUnique) * 100) : 0

  const unknownSet = useMemo(
    () => new Set(unknownEntries.map(e => e.lower)),
    [unknownEntries]
  )

  const isRtl = RTL_LANGUAGES.has(targetLang)

  // ─── Actions ─────────────────────────────────────────────────────────────

  const markKnown = useCallback((word: string) => {
    setWordEntries(prev => prev.map(e =>
      e.lower === word ? { ...e, known: true } : e
    ))
    setKnownWords(prev => {
      const next = new Set(prev)
      next.add(word)
      saveKnownWords(targetLang, next)
      return next
    })
  }, [targetLang])

  const markAllKnown = useCallback(() => {
    setWordEntries(prev => prev.map(e => ({ ...e, known: true })))
    setKnownWords(prev => {
      const next = new Set(prev)
      for (const e of wordEntries) next.add(e.lower)
      saveKnownWords(targetLang, next)
      return next
    })
  }, [wordEntries, targetLang])

  const updateTranslation = useCallback((word: string, translation: string) => {
    setWordEntries(prev => prev.map(e =>
      e.lower === word ? { ...e, translation } : e
    ))
  }, [])

  const scrollToWord = useCallback((word: string) => {
    const el = wordRefs.current[word]
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' })
      el.style.background = 'var(--unknown-bg)'
      setTimeout(() => { el.style.background = '' }, 1500)
    }
  }, [])

  const focusNextTranslation = useCallback((currentWord: string) => {
    const idx = unknownEntries.findIndex(e => e.lower === currentWord)
    if (idx < unknownEntries.length - 1) {
      const nextWord = unknownEntries[idx + 1].lower
      translationRefs.current[nextWord]?.focus()
    }
  }, [unknownEntries])

  // ─── Export ──────────────────────────────────────────────────────────────

  const getExportText = useCallback(() => {
    return unknownEntries
      .map(e => `${e.word}${e.translation ? ' — ' + e.translation : ''} (${e.frequency}x)`)
      .join('\n')
  }, [unknownEntries])

  const copyList = useCallback(async () => {
    await navigator.clipboard.writeText(getExportText())
  }, [getExportText])

  const downloadCsv = useCallback(() => {
    const header = 'Word,Translation,Frequency,Status\n'
    const rows = wordEntries.map(e =>
      `"${e.word}","${e.translation}",${e.frequency},${e.known ? 'Known' : 'Unknown'}`
    ).join('\n')
    const blob = new Blob([header + rows], { type: 'text/csv' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `reading-prep-${targetLang.toLowerCase()}-${new Date().toISOString().slice(0, 10)}.csv`
    a.click()
    URL.revokeObjectURL(url)
  }, [wordEntries, targetLang])

  const printList = useCallback(() => {
    window.print()
  }, [])

  // ─── File upload ─────────────────────────────────────────────────────────

  const handleFile = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return
    const reader = new FileReader()
    reader.onload = (ev) => {
      const content = ev.target?.result as string
      setText(content)
    }
    reader.readAsText(file)
  }, [])

  // ─── Sessions ────────────────────────────────────────────────────────────

  const saveSession = useCallback(() => {
    const session: Session = {
      id: generateId(),
      title: analysisText.slice(0, 60).replace(/\n/g, ' ') + (analysisText.length > 60 ? '...' : ''),
      language: targetLang,
      nativeLang,
      date: new Date().toISOString(),
      totalWords: totalUnique,
      knownCount,
      unknownWords: unknownEntries,
      text: analysisText,
    }
    const updated = [session, ...sessions].slice(0, 50)
    setSessions(updated)
    saveSessions(updated)
    setAppState('input')
    setText('')
    setWordEntries([])
    setAnalysisText('')
  }, [analysisText, targetLang, nativeLang, totalUnique, knownCount, unknownEntries, sessions])

  const loadSession = useCallback((session: Session) => {
    setTargetLang(session.language)
    setNativeLang(session.nativeLang)
    setText(session.text)
    setWordEntries(session.unknownWords.map(w => ({
      ...w,
      known: loadKnownWords(session.language).has(w.lower),
    })))
    setAnalysisText(session.text)
    setAppState('analysis')
  }, [])

  const deleteSession = useCallback((id: string, e: React.MouseEvent) => {
    e.stopPropagation()
    const updated = sessions.filter(s => s.id !== id)
    setSessions(updated)
    saveSessions(updated)
  }, [sessions])

  // ─── Render text with highlights ─────────────────────────────────────────

  const renderHighlightedText = useMemo(() => {
    if (!analysisText) return null
    const regex = /[\p{L}\p{M}'-]+/gu
    const parts: (string | { word: string; index: number })[] = []
    let lastIndex = 0
    let match: RegExpExecArray | null

    while ((match = regex.exec(analysisText)) !== null) {
      if (match.index > lastIndex) {
        parts.push(analysisText.slice(lastIndex, match.index))
      }
      parts.push({ word: match[0], index: match.index })
      lastIndex = regex.lastIndex
    }
    if (lastIndex < analysisText.length) {
      parts.push(analysisText.slice(lastIndex))
    }

    return parts.map((part, i) => {
      if (typeof part === 'string') {
        return <span key={i}>{part}</span>
      }
      const isUnknown = unknownSet.has(part.word.toLowerCase())
      if (isUnknown) {
        return (
          <span
            key={i}
            style={s.highlight}
            onClick={() => scrollToWord(part.word.toLowerCase())}
            title={`Click to find "${part.word}" in the word list`}
          >
            {part.word}
          </span>
        )
      }
      return <span key={i}>{part.word}</span>
    })
  }, [analysisText, unknownSet, scrollToWord])

  // ─── Render ──────────────────────────────────────────────────────────────

  return (
    <>
      <style>{s.mobileColumns}</style>
      <div style={s.app}>
        {/* Header */}
        <header style={s.header} className="no-print">
          <h1 style={s.h1}>Reading Prep</h1>
          <p style={s.tagline}>Know every word before you read</p>
        </header>

        <AnimatePresence mode="wait">
          {appState === 'input' ? (
            <motion.div
              key="input"
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -10 }}
              transition={{ duration: 0.2 }}
              className="no-print"
            >
              {/* Input Card */}
              <div style={s.card}>
                {/* Input tabs */}
                <div style={s.tabs}>
                  <button
                    style={s.tab(inputTab === 'paste')}
                    onClick={() => setInputTab('paste')}
                  >
                    Paste Text
                  </button>
                  <button
                    style={s.tab(inputTab === 'upload')}
                    onClick={() => setInputTab('upload')}
                  >
                    Upload File
                  </button>
                </div>

                {inputTab === 'paste' ? (
                  <textarea
                    style={s.textarea}
                    value={text}
                    onChange={e => setText(e.target.value)}
                    placeholder="Paste your foreign language text here..."
                    dir={isRtl ? 'rtl' : 'ltr'}
                  />
                ) : (
                  <div
                    style={s.fileInput}
                    onClick={() => fileInputRef.current?.click()}
                    onDragOver={e => { e.preventDefault(); e.currentTarget.style.borderColor = 'var(--accent)' }}
                    onDragLeave={e => { e.currentTarget.style.borderColor = 'var(--border)' }}
                    onDrop={e => {
                      e.preventDefault()
                      e.currentTarget.style.borderColor = 'var(--border)'
                      const file = e.dataTransfer.files[0]
                      if (file) {
                        const reader = new FileReader()
                        reader.onload = (ev) => {
                          setText(ev.target?.result as string)
                          setInputTab('paste')
                        }
                        reader.readAsText(file)
                      }
                    }}
                  >
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept=".txt,.text"
                      onChange={handleFile}
                      style={{ display: 'none' }}
                    />
                    <p style={{ fontSize: 15, marginBottom: 4 }}>
                      Drop a .txt file here or click to browse
                    </p>
                    <p style={{ fontSize: 13, color: 'var(--text-muted)' }}>
                      Supports plain text files
                    </p>
                  </div>
                )}

                {/* Language selectors */}
                <div style={{ ...s.row, marginTop: 16 }}>
                  <div>
                    <div style={s.label}>This text is in:</div>
                    <select
                      style={s.select}
                      value={targetLang}
                      onChange={e => setTargetLang(e.target.value)}
                    >
                      {LANGUAGES.map(l => <option key={l} value={l}>{l}</option>)}
                    </select>
                  </div>
                  <div>
                    <div style={s.label}>I speak:</div>
                    <select
                      style={s.select}
                      value={nativeLang}
                      onChange={e => setNativeLang(e.target.value)}
                    >
                      {LANGUAGES.map(l => <option key={l} value={l}>{l}</option>)}
                    </select>
                  </div>
                  <div style={{ flex: 1 }} />
                  <button
                    style={{
                      ...s.btnPrimary,
                      opacity: text.trim() ? 1 : 0.5,
                      cursor: text.trim() ? 'pointer' : 'default',
                    }}
                    onClick={analyze}
                    disabled={!text.trim()}
                  >
                    Analyze
                  </button>
                </div>
              </div>

              {/* Saved Sessions */}
              {sessions.length > 0 && (
                <div style={s.card}>
                  <h3 style={{ fontSize: 14, fontWeight: 600, marginBottom: 12, color: 'var(--text-muted)' }}>
                    Recent Sessions
                  </h3>
                  <div style={{ borderRadius: 'var(--radius)', border: '1px solid var(--border)', overflow: 'hidden' }}>
                    {sessions.slice(0, 10).map(session => (
                      <div
                        key={session.id}
                        style={s.sessionItem}
                        onClick={() => loadSession(session)}
                        onMouseEnter={e => (e.currentTarget.style.background = 'var(--surface-hover)')}
                        onMouseLeave={e => (e.currentTarget.style.background = '')}
                      >
                        <div>
                          <div style={{ fontSize: 14, fontWeight: 500 }}>{session.title}</div>
                          <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 2 }}>
                            {session.language} &middot; {session.totalWords} words &middot; {new Date(session.date).toLocaleDateString()}
                          </div>
                        </div>
                        <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                          <span style={{
                            fontSize: 12,
                            color: 'var(--known)',
                            fontWeight: 500,
                          }}>
                            {session.knownCount}/{session.totalWords}
                          </span>
                          <button
                            style={{ ...s.btnSmall, color: 'var(--danger)' }}
                            onClick={e => deleteSession(session.id, e)}
                            title="Delete session"
                          >
                            x
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Known words stat */}
              <div style={{ textAlign: 'center', color: 'var(--text-muted)', fontSize: 13, marginTop: 20 }}>
                You know {knownWords.size} {targetLang} word{knownWords.size !== 1 ? 's' : ''} so far
              </div>
            </motion.div>
          ) : (
            <motion.div
              key="analysis"
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -10 }}
              transition={{ duration: 0.2 }}
            >
              {/* Back button */}
              <div className="no-print" style={{ marginBottom: 16 }}>
                <button
                  style={s.btnSecondary}
                  onClick={() => { setAppState('input'); setWordEntries([]); setAnalysisText('') }}
                >
                  &larr; New Text
                </button>
              </div>

              {/* Comprehension bar */}
              <div style={{ ...s.card }} className="no-print">
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', marginBottom: 8 }}>
                  <span style={{ fontSize: 14, fontWeight: 500 }}>
                    You know <strong style={{ color: 'var(--known)' }}>{knownCount}</strong> of{' '}
                    <strong>{totalUnique}</strong> unique words
                  </span>
                  <span style={{
                    fontSize: 22,
                    fontWeight: 700,
                    color: comprehension >= 90 ? 'var(--known)' : comprehension >= 70 ? 'var(--unknown)' : 'var(--danger)',
                  }}>
                    {comprehension}%
                  </span>
                </div>
                <div style={s.progressBar}>
                  <motion.div
                    initial={{ width: 0 }}
                    animate={{ width: `${comprehension}%` }}
                    transition={{ duration: 0.6, ease: 'easeOut' }}
                    style={{
                      height: '100%',
                      borderRadius: 4,
                      background: comprehension >= 90
                        ? 'var(--known)'
                        : comprehension >= 70
                          ? 'var(--unknown)'
                          : 'var(--danger)',
                    }}
                  />
                </div>
                <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 6 }}>
                  {unknownEntries.length} unknown word{unknownEntries.length !== 1 ? 's' : ''} to learn
                </div>
              </div>

              {/* Two-column layout */}
              <div className="analysis-columns" style={s.columns}>
                {/* LEFT: Text with highlights */}
                <div>
                  <div style={s.panelHeader} className="no-print">
                    <h3 style={{ fontSize: 14, fontWeight: 600, color: 'var(--text-muted)' }}>Text</h3>
                  </div>
                  <div style={{ ...s.textDisplay, direction: isRtl ? 'rtl' : 'ltr' }}>
                    {renderHighlightedText}
                  </div>
                </div>

                {/* RIGHT: Unknown Words Panel */}
                <div>
                  <div style={s.panelHeader} className="no-print">
                    <h3 style={{ fontSize: 14, fontWeight: 600, color: 'var(--text-muted)' }}>
                      Unknown Words ({unknownEntries.length})
                    </h3>
                    {unknownEntries.length > 0 && (
                      <button style={s.btnSmall} onClick={markAllKnown}>
                        Mark All Known
                      </button>
                    )}
                  </div>
                  <div ref={wordPanelRef} style={s.wordList} className="no-print">
                    {unknownEntries.length === 0 ? (
                      <div style={{ padding: 40, textAlign: 'center', color: 'var(--text-muted)' }}>
                        You know all the words! Great job.
                      </div>
                    ) : (
                      unknownEntries.map(entry => (
                        <div
                          key={entry.lower}
                          ref={el => { wordRefs.current[entry.lower] = el }}
                          style={s.wordItem}
                        >
                          <span style={{ fontWeight: 600, minWidth: 80, fontSize: 14 }}>
                            {entry.word}
                          </span>
                          <span style={s.freq}>{entry.frequency}x</span>
                          <input
                            ref={el => { translationRefs.current[entry.lower] = el }}
                            style={s.translationInput}
                            placeholder="translation"
                            value={entry.translation}
                            onChange={e => updateTranslation(entry.lower, e.target.value)}
                            onKeyDown={e => {
                              if (e.key === 'Enter') {
                                e.preventDefault()
                                focusNextTranslation(entry.lower)
                              }
                            }}
                          />
                          <button
                            style={s.btnKnown}
                            onClick={() => markKnown(entry.lower)}
                            title="Mark as known"
                          >
                            I know this
                          </button>
                        </div>
                      ))
                    )}
                  </div>

                  {/* Action buttons */}
                  <div style={s.toolbar} className="no-print">
                    <button style={s.btnSecondary} onClick={copyList}>Copy List</button>
                    <button style={s.btnSecondary} onClick={downloadCsv}>Download CSV</button>
                    <button style={s.btnSecondary} onClick={printList}>Print</button>
                    <button
                      style={{ ...s.btnPrimary, marginTop: 0, fontSize: 13, padding: '8px 16px' }}
                      onClick={saveSession}
                    >
                      Save & Close
                    </button>
                  </div>
                </div>
              </div>

              {/* Output Table (print-friendly) */}
              <div style={{ ...s.card, marginTop: 20 }}>
                <h3 style={{ fontSize: 14, fontWeight: 600, color: 'var(--text-muted)', marginBottom: 12 }}>
                  Word List
                </h3>
                <div style={{ overflowX: 'auto' }}>
                  <table style={s.outputTable}>
                    <thead>
                      <tr>
                        <th style={s.th}>Word</th>
                        <th style={s.th}>Translation</th>
                        <th style={{ ...s.th, textAlign: 'center' }}>Freq</th>
                        <th style={{ ...s.th, textAlign: 'center' }}>Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {wordEntries
                        .filter(e => !e.known)
                        .map(entry => (
                          <tr key={entry.lower}>
                            <td style={{ ...s.td, fontWeight: 500 }}>{entry.word}</td>
                            <td style={{ ...s.td, color: entry.translation ? 'var(--text)' : 'var(--text-muted)' }}>
                              {entry.translation || '-'}
                            </td>
                            <td style={{ ...s.td, textAlign: 'center' }}>{entry.frequency}</td>
                            <td style={{ ...s.td, textAlign: 'center' }}>
                              <span style={{
                                fontSize: 11,
                                padding: '2px 8px',
                                borderRadius: 10,
                                background: 'var(--unknown-bg)',
                                color: 'var(--unknown)',
                                fontWeight: 500,
                              }}>
                                Unknown
                              </span>
                            </td>
                          </tr>
                        ))}
                      {wordEntries
                        .filter(e => e.known)
                        .slice(0, 20)
                        .map(entry => (
                          <tr key={entry.lower} style={{ opacity: 0.5 }}>
                            <td style={{ ...s.td, fontWeight: 500 }}>{entry.word}</td>
                            <td style={s.td}>{entry.translation || '-'}</td>
                            <td style={{ ...s.td, textAlign: 'center' }}>{entry.frequency}</td>
                            <td style={{ ...s.td, textAlign: 'center' }}>
                              <span style={{
                                fontSize: 11,
                                padding: '2px 8px',
                                borderRadius: 10,
                                background: 'var(--known-bg)',
                                color: 'var(--known)',
                                fontWeight: 500,
                              }}>
                                Known
                              </span>
                            </td>
                          </tr>
                        ))}
                    </tbody>
                  </table>
                  {knownEntries.length > 20 && (
                    <div style={{ padding: 12, textAlign: 'center', color: 'var(--text-muted)', fontSize: 12 }}>
                      + {knownEntries.length - 20} more known words
                    </div>
                  )}
                </div>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </>
  )
}

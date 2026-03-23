import { useState, useEffect, useRef, useCallback, useMemo, type CSSProperties } from 'react'
import { motion, AnimatePresence } from 'framer-motion'

// ─── Types ───────────────────────────────────────────────────────────────────

interface VocabWord {
  word: string
  translation: string
}

interface WordEntry {
  word: string
  lower: string
  frequency: number
  translation: string
  known: boolean
}

interface ChatMessage {
  role: 'user' | 'tutor'
  text: string
  timestamp: number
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
  chatHistory: ChatMessage[]
}

type View = 'words' | 'read'
type ReadState = 'input' | 'analysis'

// ─── Constants ───────────────────────────────────────────────────────────────

const LANGUAGES = [
  'Spanish', 'French', 'German', 'Italian', 'Portuguese',
  'Arabic', 'Japanese', 'Korean', 'Chinese', 'Russian',
  'Dutch', 'Swedish', 'Turkish', 'Hindi', 'English',
] as const

const RTL_LANGUAGES = new Set(['Arabic', 'Hebrew'])

const HUB_URL = 'http://localhost:8420'

const STORAGE = {
  vocab: 'reading-assistant-vocab',
  sessions: 'reading-assistant-sessions',
  targetLang: 'reading-assistant-target-lang',
  nativeLang: 'reading-assistant-native-lang',
  theme: 'reading-assistant-theme',
  chatHistory: 'reading-assistant-chat',
} as const

// ─── Storage helpers ─────────────────────────────────────────────────────────

function loadVocab(lang: string): VocabWord[] {
  try {
    const data = localStorage.getItem(STORAGE.vocab)
    if (!data) return []
    const all = JSON.parse(data) as Record<string, VocabWord[]>
    return all[lang] ?? []
  } catch { return [] }
}

function saveVocab(lang: string, words: VocabWord[]) {
  try {
    const raw = localStorage.getItem(STORAGE.vocab)
    const all = raw ? (JSON.parse(raw) as Record<string, VocabWord[]>) : {}
    all[lang] = words
    localStorage.setItem(STORAGE.vocab, JSON.stringify(all))
  } catch { /* */ }
}

function vocabToSet(words: VocabWord[]): Set<string> {
  return new Set(words.map(w => w.word.toLowerCase()))
}

function loadSessions(): Session[] {
  try {
    const d = localStorage.getItem(STORAGE.sessions)
    return d ? JSON.parse(d) : []
  } catch { return [] }
}

function saveSessions(s: Session[]) {
  try { localStorage.setItem(STORAGE.sessions, JSON.stringify(s)) } catch { /* */ }
}

function loadPref(key: string, fallback: string): string {
  try { return localStorage.getItem(key) ?? fallback } catch { return fallback }
}

function loadChatHistory(textKey: string): ChatMessage[] {
  try {
    const d = localStorage.getItem(STORAGE.chatHistory)
    if (!d) return []
    const all = JSON.parse(d) as Record<string, ChatMessage[]>
    return all[textKey] ?? []
  } catch { return [] }
}

function saveChatHistory(textKey: string, messages: ChatMessage[]) {
  try {
    const raw = localStorage.getItem(STORAGE.chatHistory)
    const all = raw ? (JSON.parse(raw) as Record<string, ChatMessage[]>) : {}
    all[textKey] = messages
    localStorage.setItem(STORAGE.chatHistory, JSON.stringify(all))
  } catch { /* */ }
}

function generateId(): string {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 6)
}

function textKey(text: string): string {
  return text.slice(0, 50).replace(/\s+/g, ' ').trim()
}

// ─── Tokenization ────────────────────────────────────────────────────────────

function tokenize(text: string): Map<string, number> {
  const freq = new Map<string, number>()
  const words = text.match(/[\p{L}\p{M}'-]+/gu) ?? []
  for (const raw of words) {
    const w = raw.toLowerCase()
    if (w.length < 1) continue
    freq.set(w, (freq.get(w) ?? 0) + 1)
  }
  return freq
}

// ─── AI Hub ──────────────────────────────────────────────────────────────────

async function checkHubAvailable(): Promise<boolean> {
  try {
    const r = await fetch(`${HUB_URL}/health`, { signal: AbortSignal.timeout(2000) })
    return r.ok
  } catch { return false }
}

async function askTutor(
  prompt: string,
  studyText: string,
  knownSnippet: string,
  unknownSnippet: string,
  targetLang: string,
  nativeLang: string,
): Promise<string> {
  const systemPrompt = `You are a ${targetLang} language tutor helping a ${nativeLang}-speaking student read a ${targetLang} text. The student's known vocabulary includes: ${knownSnippet}. Words they don't know: ${unknownSnippet}. The text being studied:\n\n${studyText.slice(0, 1500)}\n\nAnswer concisely and helpfully in ${nativeLang}. If the student asks about a word, provide the translation and a brief usage note.`

  const res = await fetch(`${HUB_URL}/generate/text`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      prompt: `${systemPrompt}\n\nStudent asks: ${prompt}`,
      model: 'llama3.2:3b',
    }),
  })
  const { job_id } = await res.json()

  for (let i = 0; i < 60; i++) {
    await new Promise(r => setTimeout(r, 1500))
    const job = await fetch(`${HUB_URL}/jobs/${job_id}`).then(r => r.json())
    if (job.status === 'completed') return job.output?.text ?? job.output ?? 'No response.'
    if (job.status === 'failed') throw new Error('Generation failed')
  }
  throw new Error('Timeout')
}

async function translateWord(
  word: string,
  targetLang: string,
  nativeLang: string,
  context: string,
): Promise<string> {
  const prompt = `Translate the ${targetLang} word "${word}" to ${nativeLang}. Context: "${context.slice(0, 200)}". Reply with ONLY the translation, nothing else.`
  const res = await fetch(`${HUB_URL}/generate/text`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ prompt, model: 'llama3.2:3b' }),
  })
  const { job_id } = await res.json()
  for (let i = 0; i < 40; i++) {
    await new Promise(r => setTimeout(r, 1500))
    const job = await fetch(`${HUB_URL}/jobs/${job_id}`).then(r => r.json())
    if (job.status === 'completed') return (job.output?.text ?? job.output ?? '').trim()
    if (job.status === 'failed') return ''
  }
  return ''
}

// ─── Styles (Skit Trainer aesthetic) ─────────────────────────────────────────

const s = {
  app: {
    maxWidth: 1200,
    margin: '0 auto',
    padding: '0 20px 80px',
    minHeight: '100dvh',
  } as CSSProperties,

  header: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: '16px 0',
    marginBottom: 24,
    borderBottom: '1px solid var(--border)',
  } as CSSProperties,

  headerLeft: {
    display: 'flex',
    alignItems: 'center',
    gap: 12,
  } as CSSProperties,

  logo: {
    fontSize: 24,
    fontWeight: 800,
    letterSpacing: '-0.5px',
    color: 'var(--green-main)',
  } as CSSProperties,

  headerRight: {
    display: 'flex',
    alignItems: 'center',
    gap: 12,
  } as CSSProperties,

  themeBtn: {
    width: 38,
    height: 38,
    borderRadius: 'var(--radius-sm)',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    fontSize: 18,
    border: '1px solid var(--border)',
    background: 'var(--surface)',
    transition: 'all 0.2s',
  } as CSSProperties,

  tabBar: {
    display: 'flex',
    gap: 0,
    marginBottom: 24,
    borderRadius: 'var(--radius)',
    overflow: 'hidden',
    border: '1px solid var(--border)',
    width: 'fit-content',
  } as CSSProperties,

  tab: (active: boolean): CSSProperties => ({
    padding: '10px 24px',
    fontSize: 14,
    fontWeight: 600,
    background: active ? 'var(--green-main)' : 'var(--surface)',
    color: active ? '#fff' : 'var(--text-secondary)',
    transition: 'all 0.2s',
  }),

  card: {
    background: 'var(--surface)',
    borderRadius: 'var(--radius)',
    border: '1px solid var(--border)',
    padding: 24,
    marginBottom: 20,
  } as CSSProperties,

  cardTitle: {
    fontSize: 13,
    fontWeight: 700,
    textTransform: 'uppercase' as const,
    letterSpacing: '0.5px',
    color: 'var(--text-secondary)',
    marginBottom: 16,
  } as CSSProperties,

  btnPrimary: {
    padding: '10px 24px',
    fontSize: 14,
    fontWeight: 600,
    background: 'var(--green-main)',
    color: '#fff',
    borderRadius: 'var(--radius-sm)',
    transition: 'all 0.2s',
  } as CSSProperties,

  btnSecondary: {
    padding: '8px 16px',
    fontSize: 13,
    fontWeight: 500,
    background: 'var(--surface)',
    color: 'var(--text)',
    borderRadius: 'var(--radius-sm)',
    border: '1px solid var(--border)',
    transition: 'all 0.2s',
  } as CSSProperties,

  btnSmall: {
    padding: '4px 10px',
    fontSize: 12,
    fontWeight: 500,
    borderRadius: 'var(--radius-sm)',
    border: '1px solid var(--border)',
    transition: 'all 0.15s',
  } as CSSProperties,

  btnPink: {
    padding: '5px 12px',
    fontSize: 12,
    fontWeight: 600,
    borderRadius: 'var(--radius-sm)',
    background: 'var(--pink-faded)',
    color: 'var(--pink-dark)',
    border: 'none',
    transition: 'all 0.15s',
  } as CSSProperties,

  btnGreen: {
    padding: '5px 12px',
    fontSize: 12,
    fontWeight: 600,
    borderRadius: 'var(--radius-sm)',
    background: 'var(--green-faded)',
    color: 'var(--green-main)',
    border: 'none',
    transition: 'all 0.15s',
  } as CSSProperties,

  select: {
    padding: '8px 12px',
    fontSize: 14,
    borderRadius: 'var(--radius-sm)',
    background: 'var(--surface)',
    border: '1px solid var(--border)',
    color: 'var(--text)',
    minWidth: 140,
    width: 'auto',
  } as CSSProperties,

  label: {
    fontSize: 12,
    color: 'var(--text-secondary)',
    fontWeight: 600,
    marginBottom: 4,
    textTransform: 'uppercase' as const,
    letterSpacing: '0.3px',
  } as CSSProperties,

  textarea: {
    width: '100%',
    minHeight: 200,
    fontSize: 15,
    lineHeight: 1.7,
    padding: 16,
    borderRadius: 'var(--radius-sm)',
    background: 'var(--surface-alt)',
    border: '1px solid var(--border)',
    color: 'var(--text)',
    resize: 'vertical' as const,
  } as CSSProperties,

  progressBar: {
    width: '100%',
    height: 8,
    background: 'var(--green-faded)',
    borderRadius: 4,
    overflow: 'hidden',
  } as CSSProperties,

  columns: {
    display: 'grid',
    gridTemplateColumns: '1fr 380px',
    gap: 20,
    alignItems: 'start',
  } as CSSProperties,

  textDisplay: {
    lineHeight: 2,
    fontSize: 16,
    padding: 20,
    background: 'var(--surface-alt)',
    borderRadius: 'var(--radius)',
    border: '1px solid var(--border)',
    maxHeight: 600,
    overflowY: 'auto' as const,
  } as CSSProperties,

  highlight: {
    backgroundColor: 'var(--pink-faded)',
    color: 'var(--pink-dark)',
    padding: '1px 4px',
    borderRadius: 3,
    cursor: 'pointer',
    fontWeight: 500,
    transition: 'background 0.15s',
  } as CSSProperties,

  wordItem: {
    display: 'flex',
    alignItems: 'center',
    gap: 8,
    padding: '8px 12px',
    borderBottom: '1px solid var(--border)',
    transition: 'background 0.15s',
  } as CSSProperties,

  wordList: {
    maxHeight: 500,
    overflowY: 'auto' as const,
    borderRadius: 'var(--radius-sm)',
    border: '1px solid var(--border)',
  } as CSSProperties,

  freq: {
    fontSize: 11,
    color: 'var(--text-dim)',
    fontWeight: 500,
    minWidth: 24,
    textAlign: 'center' as const,
  } as CSSProperties,

  translationInput: {
    flex: 1,
    padding: '4px 8px',
    fontSize: 13,
    background: 'var(--surface-alt)',
    border: '1px solid var(--border)',
    borderRadius: 'var(--radius-sm)',
    color: 'var(--text)',
    minWidth: 0,
    width: 'auto',
  } as CSSProperties,

  vocabItem: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: '6px 12px',
    borderBottom: '1px solid var(--border)',
    fontSize: 13,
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

  fileInput: {
    padding: '40px 20px',
    border: '2px dashed var(--border)',
    borderRadius: 'var(--radius)',
    textAlign: 'center' as const,
    color: 'var(--text-secondary)',
    cursor: 'pointer',
    transition: 'border-color 0.2s',
  } as CSSProperties,

  // Chat/Tutor styles
  chatPanel: {
    position: 'fixed' as const,
    bottom: 0,
    right: 20,
    width: 400,
    maxHeight: '60vh',
    background: 'var(--surface)',
    borderRadius: '12px 12px 0 0',
    border: '1px solid var(--border)',
    borderBottom: 'none',
    display: 'flex',
    flexDirection: 'column' as const,
    boxShadow: '0 -4px 20px rgba(0,0,0,0.1)',
    zIndex: 100,
  } as CSSProperties,

  chatHeader: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: '12px 16px',
    borderBottom: '1px solid var(--border)',
    cursor: 'pointer',
  } as CSSProperties,

  chatMessages: {
    flex: 1,
    overflowY: 'auto' as const,
    padding: '12px 16px',
    display: 'flex',
    flexDirection: 'column' as const,
    gap: 10,
    minHeight: 200,
    maxHeight: 'calc(60vh - 120px)',
  } as CSSProperties,

  chatInputRow: {
    display: 'flex',
    gap: 8,
    padding: '12px 16px',
    borderTop: '1px solid var(--border)',
  } as CSSProperties,

  msgUser: {
    alignSelf: 'flex-end' as const,
    background: 'var(--green-main)',
    color: '#fff',
    padding: '8px 12px',
    borderRadius: '12px 12px 4px 12px',
    fontSize: 13,
    maxWidth: '80%',
    lineHeight: 1.5,
  } as CSSProperties,

  msgTutor: {
    alignSelf: 'flex-start' as const,
    background: 'var(--surface-alt)',
    color: 'var(--text)',
    padding: '8px 12px',
    borderRadius: '12px 12px 12px 4px',
    fontSize: 13,
    maxWidth: '80%',
    lineHeight: 1.5,
  } as CSSProperties,

  badge: {
    fontSize: 11,
    fontWeight: 600,
    padding: '2px 8px',
    borderRadius: 10,
    background: 'var(--green-faded)',
    color: 'var(--green-main)',
  } as CSSProperties,

  stat: {
    fontSize: 36,
    fontWeight: 800,
    color: 'var(--green-main)',
    lineHeight: 1,
  } as CSSProperties,

  statLabel: {
    fontSize: 12,
    color: 'var(--text-secondary)',
    fontWeight: 500,
    marginTop: 4,
  } as CSSProperties,

  toolbar: {
    display: 'flex',
    gap: 8,
    flexWrap: 'wrap' as const,
    marginTop: 12,
  } as CSSProperties,

  row: {
    display: 'flex',
    gap: 12,
    alignItems: 'center',
    flexWrap: 'wrap' as const,
  } as CSSProperties,

  panelHeader: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 12,
  } as CSSProperties,

  tutorToggle: {
    position: 'fixed' as const,
    bottom: 20,
    right: 20,
    padding: '12px 20px',
    fontSize: 14,
    fontWeight: 600,
    background: 'var(--green-main)',
    color: '#fff',
    borderRadius: 24,
    boxShadow: '0 4px 12px rgba(5,150,105,0.3)',
    zIndex: 99,
    display: 'flex',
    alignItems: 'center',
    gap: 8,
    transition: 'all 0.2s',
  } as CSSProperties,
}

// ─── App ─────────────────────────────────────────────────────────────────────

export default function App() {
  // Theme
  const [dark, setDark] = useState(() => loadPref(STORAGE.theme, 'light') === 'dark')

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', dark ? 'dark' : 'light')
    localStorage.setItem(STORAGE.theme, dark ? 'dark' : 'light')
  }, [dark])

  // Navigation
  const [view, setView] = useState<View>('read')
  const [readState, setReadState] = useState<ReadState>('input')

  // Language
  const [targetLang, setTargetLang] = useState(() => loadPref(STORAGE.targetLang, 'Spanish'))
  const [nativeLang, setNativeLang] = useState(() => loadPref(STORAGE.nativeLang, 'English'))

  useEffect(() => { localStorage.setItem(STORAGE.targetLang, targetLang) }, [targetLang])
  useEffect(() => { localStorage.setItem(STORAGE.nativeLang, nativeLang) }, [nativeLang])

  // Vocab knowledge base
  const [vocab, setVocab] = useState<VocabWord[]>(() => loadVocab(targetLang))
  const knownSet = useMemo(() => vocabToSet(vocab), [vocab])

  useEffect(() => { setVocab(loadVocab(targetLang)) }, [targetLang])

  const addToVocab = useCallback((word: string, translation: string) => {
    setVocab(prev => {
      const lower = word.toLowerCase()
      if (prev.some(w => w.word.toLowerCase() === lower)) return prev
      const next = [...prev, { word: lower, translation }]
      saveVocab(targetLang, next)
      return next
    })
  }, [targetLang])

  const removeFromVocab = useCallback((word: string) => {
    setVocab(prev => {
      const next = prev.filter(w => w.word !== word)
      saveVocab(targetLang, next)
      return next
    })
  }, [targetLang])

  const clearVocab = useCallback(() => {
    setVocab([])
    saveVocab(targetLang, [])
  }, [targetLang])

  // Vocab import
  const [vocabImportText, setVocabImportText] = useState('')
  const [showVocabImport, setShowVocabImport] = useState(false)
  const [manualWord, setManualWord] = useState('')
  const [manualTranslation, setManualTranslation] = useState('')

  const importVocab = useCallback(() => {
    const lines = vocabImportText.split('\n').filter(l => l.trim())
    const newWords: VocabWord[] = []
    for (const line of lines) {
      // Support: word = translation, word - translation, word, translation, word;translation, word\ttranslation
      const match = line.match(/^(.+?)\s*[=\-;,\t]\s*(.+)$/)
      if (match) {
        newWords.push({ word: match[1].trim().toLowerCase(), translation: match[2].trim() })
      } else {
        newWords.push({ word: line.trim().toLowerCase(), translation: '' })
      }
    }
    setVocab(prev => {
      const existing = new Set(prev.map(w => w.word))
      const merged = [...prev, ...newWords.filter(w => !existing.has(w.word))]
      saveVocab(targetLang, merged)
      return merged
    })
    setVocabImportText('')
    setShowVocabImport(false)
  }, [vocabImportText, targetLang])

  const addManualWord = useCallback(() => {
    if (!manualWord.trim()) return
    addToVocab(manualWord.trim(), manualTranslation.trim())
    setManualWord('')
    setManualTranslation('')
  }, [manualWord, manualTranslation, addToVocab])

  // Text analysis
  const [text, setText] = useState('')
  const [analysisText, setAnalysisText] = useState('')
  const [wordEntries, setWordEntries] = useState<WordEntry[]>([])
  const fileInputRef = useRef<HTMLInputElement>(null)
  const wordRefs = useRef<Record<string, HTMLDivElement | null>>({})
  const translationRefs = useRef<Record<string, HTMLInputElement | null>>({})

  // Sessions
  const [sessions, setSessions] = useState<Session[]>(() => loadSessions())

  // AI state
  const [hubAvailable, setHubAvailable] = useState(false)
  const [translatingWord, setTranslatingWord] = useState<string | null>(null)

  useEffect(() => {
    checkHubAvailable().then(setHubAvailable)
    const interval = setInterval(() => checkHubAvailable().then(setHubAvailable), 15000)
    return () => clearInterval(interval)
  }, [])

  // Chat/Tutor
  const [chatOpen, setChatOpen] = useState(false)
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([])
  const [chatInput, setChatInput] = useState('')
  const [chatLoading, setChatLoading] = useState(false)
  const chatEndRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [chatMessages])

  // Load chat when text changes
  useEffect(() => {
    if (analysisText) {
      setChatMessages(loadChatHistory(textKey(analysisText)))
    }
  }, [analysisText])

  // Derived
  const unknownEntries = useMemo(() => wordEntries.filter(e => !e.known), [wordEntries])
  const knownEntries = useMemo(() => wordEntries.filter(e => e.known), [wordEntries])
  const totalUnique = wordEntries.length
  const knownCount = knownEntries.length
  const comprehension = totalUnique > 0 ? Math.round((knownCount / totalUnique) * 100) : 0
  const unknownSet = useMemo(() => new Set(unknownEntries.map(e => e.lower)), [unknownEntries])
  const isRtl = RTL_LANGUAGES.has(targetLang)

  // ─── Analysis ──────────────────────────────────────────────────────────────

  const analyze = useCallback(() => {
    if (!text.trim()) return
    const freq = tokenize(text)
    const currentKnown = vocabToSet(loadVocab(targetLang))

    const entries: WordEntry[] = []
    for (const [word, count] of freq) {
      entries.push({
        word,
        lower: word,
        frequency: count,
        translation: '',
        known: currentKnown.has(word),
      })
    }
    entries.sort((a, b) => {
      if (a.known !== b.known) return a.known ? 1 : -1
      return b.frequency - a.frequency
    })

    setWordEntries(entries)
    setAnalysisText(text)
    setReadState('analysis')
  }, [text, targetLang])

  // ─── Actions ───────────────────────────────────────────────────────────────

  const markKnown = useCallback((word: string, translation?: string) => {
    const entry = wordEntries.find(e => e.lower === word)
    const trans = translation || entry?.translation || ''
    addToVocab(word, trans)
    setWordEntries(prev => prev.map(e =>
      e.lower === word ? { ...e, known: true } : e
    ))
  }, [wordEntries, addToVocab])

  const addAllToVocab = useCallback(() => {
    for (const e of unknownEntries) {
      addToVocab(e.word, e.translation)
    }
    setWordEntries(prev => prev.map(e => ({ ...e, known: true })))
  }, [unknownEntries, addToVocab])

  const updateTranslation = useCallback((word: string, translation: string) => {
    setWordEntries(prev => prev.map(e =>
      e.lower === word ? { ...e, translation } : e
    ))
  }, [])

  const scrollToWord = useCallback((word: string) => {
    const el = wordRefs.current[word]
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' })
      el.style.background = 'var(--pink-faded)'
      setTimeout(() => { el.style.background = '' }, 1500)
    }
  }, [])

  const focusNextTranslation = useCallback((currentWord: string) => {
    const idx = unknownEntries.findIndex(e => e.lower === currentWord)
    if (idx < unknownEntries.length - 1) {
      translationRefs.current[unknownEntries[idx + 1].lower]?.focus()
    }
  }, [unknownEntries])

  // AI translate word
  const aiTranslateWord = useCallback(async (word: string) => {
    if (!hubAvailable) return
    setTranslatingWord(word)
    try {
      const trans = await translateWord(word, targetLang, nativeLang, analysisText)
      if (trans) updateTranslation(word, trans)
    } catch { /* */ }
    setTranslatingWord(null)
  }, [hubAvailable, targetLang, nativeLang, analysisText, updateTranslation])

  // Export
  const exportList = useCallback(() => {
    const lines = unknownEntries.map(e =>
      `${e.word}${e.translation ? ' = ' + e.translation : ''}`
    ).join('\n')
    navigator.clipboard.writeText(lines)
  }, [unknownEntries])

  // File upload
  const handleFile = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return
    const reader = new FileReader()
    reader.onload = (ev) => setText(ev.target?.result as string)
    reader.readAsText(file)
  }, [])

  // Sessions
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
      chatHistory: chatMessages,
    }
    const updated = [session, ...sessions].slice(0, 50)
    setSessions(updated)
    saveSessions(updated)
    setReadState('input')
    setText('')
    setWordEntries([])
    setAnalysisText('')
    setChatMessages([])
    setChatOpen(false)
  }, [analysisText, targetLang, nativeLang, totalUnique, knownCount, unknownEntries, sessions, chatMessages])

  const loadSession = useCallback((session: Session) => {
    setTargetLang(session.language)
    setNativeLang(session.nativeLang)
    setText(session.text)
    const currentKnown = vocabToSet(loadVocab(session.language))
    const entries = session.unknownWords.map(w => ({
      ...w,
      known: currentKnown.has(w.lower),
    }))
    setWordEntries(entries)
    setAnalysisText(session.text)
    setChatMessages(session.chatHistory ?? [])
    setReadState('analysis')
  }, [])

  const deleteSession = useCallback((id: string, e: React.MouseEvent) => {
    e.stopPropagation()
    const updated = sessions.filter(s => s.id !== id)
    setSessions(updated)
    saveSessions(updated)
  }, [sessions])

  // Chat
  const sendChat = useCallback(async () => {
    if (!chatInput.trim() || chatLoading) return
    const userMsg: ChatMessage = { role: 'user', text: chatInput.trim(), timestamp: Date.now() }
    const updated = [...chatMessages, userMsg]
    setChatMessages(updated)
    setChatInput('')
    setChatLoading(true)

    try {
      const knownSnippet = vocab.slice(0, 50).map(w => w.word).join(', ')
      const unknownSnippet = unknownEntries.slice(0, 30).map(e => e.word).join(', ')
      const reply = await askTutor(userMsg.text, analysisText, knownSnippet, unknownSnippet, targetLang, nativeLang)
      const tutorMsg: ChatMessage = { role: 'tutor', text: reply, timestamp: Date.now() }
      const withReply = [...updated, tutorMsg]
      setChatMessages(withReply)
      saveChatHistory(textKey(analysisText), withReply)
    } catch {
      const errMsg: ChatMessage = { role: 'tutor', text: 'Sorry, I could not generate a response. Is the AI backend running?', timestamp: Date.now() }
      const withErr = [...updated, errMsg]
      setChatMessages(withErr)
    }
    setChatLoading(false)
  }, [chatInput, chatLoading, chatMessages, vocab, unknownEntries, analysisText, targetLang, nativeLang])

  // ─── Render highlighted text ───────────────────────────────────────────────

  const renderHighlightedText = useMemo(() => {
    if (!analysisText) return null
    const regex = /[\p{L}\p{M}'-]+/gu
    const parts: (string | { word: string; index: number })[] = []
    let lastIndex = 0
    let match: RegExpExecArray | null

    while ((match = regex.exec(analysisText)) !== null) {
      if (match.index > lastIndex) parts.push(analysisText.slice(lastIndex, match.index))
      parts.push({ word: match[0], index: match.index })
      lastIndex = regex.lastIndex
    }
    if (lastIndex < analysisText.length) parts.push(analysisText.slice(lastIndex))

    return parts.map((part, i) => {
      if (typeof part === 'string') return <span key={i}>{part}</span>
      const isUnknown = unknownSet.has(part.word.toLowerCase())
      if (isUnknown) {
        return (
          <span
            key={i}
            style={s.highlight}
            onClick={() => {
              scrollToWord(part.word.toLowerCase())
              if (hubAvailable) aiTranslateWord(part.word.toLowerCase())
            }}
            title={`Click to find "${part.word}"`}
          >
            {part.word}
          </span>
        )
      }
      return <span key={i}>{part.word}</span>
    })
  }, [analysisText, unknownSet, scrollToWord, hubAvailable, aiTranslateWord])

  // ─── Render ────────────────────────────────────────────────────────────────

  return (
    <div style={s.app}>
      {/* Header */}
      <header style={s.header}>
        <div style={s.headerLeft}>
          <span style={s.logo}>Reading Assistant</span>
          {hubAvailable && (
            <span style={{ ...s.badge, background: 'var(--green-faded)', color: 'var(--green-main)' }}>
              AI Connected
            </span>
          )}
        </div>
        <div style={s.headerRight}>
          <button
            style={s.themeBtn}
            onClick={() => setDark(d => !d)}
            title="Toggle theme"
          >
            {dark ? '\u2600' : '\u263E'}
          </button>
        </div>
      </header>

      {/* Tab bar */}
      <div style={s.tabBar}>
        <button style={s.tab(view === 'words')} onClick={() => setView('words')}>
          My Words
        </button>
        <button style={s.tab(view === 'read')} onClick={() => setView('read')}>
          Read
        </button>
      </div>

      <AnimatePresence mode="wait">
        {/* ═══ MY WORDS VIEW ═══ */}
        {view === 'words' && (
          <motion.div
            key="words"
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -10 }}
            transition={{ duration: 0.2 }}
          >
            {/* Stats */}
            <div style={s.card}>
              <div style={{ display: 'flex', gap: 32, alignItems: 'center' }}>
                <div>
                  <div style={s.stat}>{vocab.length}</div>
                  <div style={s.statLabel}>{targetLang} words known</div>
                </div>
                <div style={{ flex: 1 }}>
                  <div style={s.label}>Language</div>
                  <select
                    style={s.select}
                    value={targetLang}
                    onChange={e => setTargetLang(e.target.value)}
                  >
                    {LANGUAGES.map(l => <option key={l} value={l}>{l}</option>)}
                  </select>
                </div>
              </div>
            </div>

            {/* Add word manually */}
            <div style={s.card}>
              <div style={s.cardTitle}>Add a word</div>
              <div style={{ display: 'flex', gap: 8 }}>
                <input
                  style={{ flex: 1 }}
                  placeholder="Word"
                  value={manualWord}
                  onChange={e => setManualWord(e.target.value)}
                  onKeyDown={e => e.key === 'Enter' && addManualWord()}
                />
                <input
                  style={{ flex: 1 }}
                  placeholder="Translation (optional)"
                  value={manualTranslation}
                  onChange={e => setManualTranslation(e.target.value)}
                  onKeyDown={e => e.key === 'Enter' && addManualWord()}
                />
                <button style={s.btnPrimary} onClick={addManualWord}>Add</button>
              </div>
            </div>

            {/* Import */}
            <div style={s.card}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <div style={s.cardTitle}>Import vocabulary</div>
                <button
                  style={s.btnSmall}
                  onClick={() => setShowVocabImport(!showVocabImport)}
                >
                  {showVocabImport ? 'Cancel' : 'Import List'}
                </button>
              </div>
              <AnimatePresence>
                {showVocabImport && (
                  <motion.div
                    initial={{ height: 0, opacity: 0 }}
                    animate={{ height: 'auto', opacity: 1 }}
                    exit={{ height: 0, opacity: 0 }}
                    style={{ overflow: 'hidden' }}
                  >
                    <textarea
                      style={{ ...s.textarea, minHeight: 120, marginTop: 8 }}
                      placeholder="Paste word list (one per line)&#10;Format: word = translation&#10;Or: word - translation&#10;Or just words (one per line)"
                      value={vocabImportText}
                      onChange={e => setVocabImportText(e.target.value)}
                    />
                    <div style={{ marginTop: 8, display: 'flex', gap: 8 }}>
                      <button style={s.btnPrimary} onClick={importVocab}>
                        Import {vocabImportText.split('\n').filter(l => l.trim()).length} words
                      </button>
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>

            {/* Word list */}
            <div style={s.card}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
                <div style={s.cardTitle}>Your vocabulary ({vocab.length})</div>
                {vocab.length > 0 && (
                  <button style={{ ...s.btnSmall, color: 'var(--incorrect)' }} onClick={clearVocab}>
                    Clear All
                  </button>
                )}
              </div>
              {vocab.length === 0 ? (
                <div style={{ padding: 40, textAlign: 'center', color: 'var(--text-dim)' }}>
                  No words yet. Add words manually or import a list.
                </div>
              ) : (
                <div style={{ ...s.wordList, maxHeight: 400 }}>
                  {vocab.map(w => (
                    <div key={w.word} style={s.vocabItem}>
                      <span style={{ fontWeight: 600 }}>{w.word}</span>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                        <span style={{ color: 'var(--text-secondary)', fontSize: 13 }}>
                          {w.translation || '—'}
                        </span>
                        <button
                          style={{ ...s.btnSmall, color: 'var(--incorrect)', padding: '2px 6px', fontSize: 11 }}
                          onClick={() => removeFromVocab(w.word)}
                          title="Remove"
                        >
                          x
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </motion.div>
        )}

        {/* ═══ READ VIEW ═══ */}
        {view === 'read' && readState === 'input' && (
          <motion.div
            key="read-input"
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -10 }}
            transition={{ duration: 0.2 }}
          >
            {/* Text input card */}
            <div style={s.card}>
              <div style={s.cardTitle}>Paste or upload your text</div>
              <textarea
                style={s.textarea}
                value={text}
                onChange={e => setText(e.target.value)}
                placeholder="Paste your foreign language text here..."
                dir={isRtl ? 'rtl' : 'ltr'}
              />

              {/* File upload */}
              <div
                style={{ ...s.fileInput, marginTop: 12 }}
                onClick={() => fileInputRef.current?.click()}
                onDragOver={e => { e.preventDefault(); e.currentTarget.style.borderColor = 'var(--green-main)' }}
                onDragLeave={e => { e.currentTarget.style.borderColor = 'var(--border)' }}
                onDrop={e => {
                  e.preventDefault()
                  e.currentTarget.style.borderColor = 'var(--border)'
                  const file = e.dataTransfer.files[0]
                  if (file) {
                    const reader = new FileReader()
                    reader.onload = (ev) => setText(ev.target?.result as string)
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
                <p style={{ fontSize: 14 }}>Drop a .txt file here or click to browse</p>
              </div>

              {/* Language selectors + Analyze */}
              <div style={{ ...s.row, marginTop: 16 }}>
                <div>
                  <div style={s.label}>Text language</div>
                  <select style={s.select} value={targetLang} onChange={e => setTargetLang(e.target.value)}>
                    {LANGUAGES.map(l => <option key={l} value={l}>{l}</option>)}
                  </select>
                </div>
                <div>
                  <div style={s.label}>I speak</div>
                  <select style={s.select} value={nativeLang} onChange={e => setNativeLang(e.target.value)}>
                    {LANGUAGES.map(l => <option key={l} value={l}>{l}</option>)}
                  </select>
                </div>
                <div style={{ flex: 1 }} />
                <button
                  style={{
                    ...s.btnPrimary,
                    opacity: text.trim() ? 1 : 0.4,
                    cursor: text.trim() ? 'pointer' : 'default',
                    padding: '12px 32px',
                    fontSize: 15,
                  }}
                  onClick={analyze}
                  disabled={!text.trim()}
                >
                  Analyze
                </button>
              </div>
            </div>

            {/* Known words info */}
            <div style={{ textAlign: 'center', color: 'var(--text-secondary)', fontSize: 13, marginBottom: 24 }}>
              You know <strong style={{ color: 'var(--green-main)' }}>{knownSet.size}</strong> {targetLang} words
            </div>

            {/* Saved Sessions */}
            {sessions.length > 0 && (
              <div style={s.card}>
                <div style={s.cardTitle}>Saved Sessions</div>
                <div style={{ borderRadius: 'var(--radius-sm)', border: '1px solid var(--border)', overflow: 'hidden' }}>
                  {sessions.slice(0, 10).map(session => (
                    <div
                      key={session.id}
                      style={s.sessionItem}
                      onClick={() => loadSession(session)}
                      onMouseEnter={e => (e.currentTarget.style.background = 'var(--surface-alt)')}
                      onMouseLeave={e => (e.currentTarget.style.background = '')}
                    >
                      <div>
                        <div style={{ fontSize: 14, fontWeight: 500 }}>{session.title}</div>
                        <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginTop: 2 }}>
                          {session.language} &middot; {session.totalWords} words &middot; {new Date(session.date).toLocaleDateString()}
                        </div>
                      </div>
                      <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                        <span style={{
                          ...s.badge,
                          background: session.knownCount / session.totalWords >= 0.8
                            ? 'var(--green-faded)' : 'var(--pink-faded)',
                          color: session.knownCount / session.totalWords >= 0.8
                            ? 'var(--green-main)' : 'var(--pink-dark)',
                        }}>
                          {Math.round((session.knownCount / session.totalWords) * 100)}%
                        </span>
                        <button
                          style={{ ...s.btnSmall, color: 'var(--incorrect)', border: 'none' }}
                          onClick={e => deleteSession(session.id, e)}
                          title="Delete"
                        >
                          x
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </motion.div>
        )}

        {/* ═══ ANALYSIS VIEW ═══ */}
        {view === 'read' && readState === 'analysis' && (
          <motion.div
            key="analysis"
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -10 }}
            transition={{ duration: 0.2 }}
          >
            {/* Back button */}
            <div style={{ marginBottom: 16 }}>
              <button
                style={s.btnSecondary}
                onClick={() => { setReadState('input'); setWordEntries([]); setAnalysisText(''); setChatOpen(false) }}
              >
                &larr; New Text
              </button>
            </div>

            {/* Comprehension bar */}
            <div style={s.card}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', marginBottom: 8 }}>
                <span style={{ fontSize: 14, fontWeight: 500 }}>
                  You know <strong style={{ color: 'var(--green-main)' }}>{knownCount}</strong> of{' '}
                  <strong>{totalUnique}</strong> unique words
                </span>
                <span style={{
                  fontSize: 28,
                  fontWeight: 800,
                  color: comprehension >= 90 ? 'var(--green-main)' : comprehension >= 70 ? 'var(--pink)' : 'var(--incorrect)',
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
                      ? 'var(--green-main)'
                      : comprehension >= 70
                        ? 'var(--pink)'
                        : 'var(--incorrect)',
                  }}
                />
              </div>
              <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginTop: 6 }}>
                {unknownEntries.length} unknown word{unknownEntries.length !== 1 ? 's' : ''} to learn
                {unknownEntries.length > 0 && (
                  <span style={{ color: 'var(--pink-dark)', marginLeft: 8 }}>
                    Highlighted in pink below
                  </span>
                )}
              </div>
            </div>

            {/* Two-column layout */}
            <div className="analysis-columns" style={s.columns}>
              {/* LEFT: Text */}
              <div>
                <div style={s.panelHeader}>
                  <h3 style={{ fontSize: 13, fontWeight: 700, color: 'var(--text-secondary)', textTransform: 'uppercase', letterSpacing: '0.5px' }}>
                    Text
                  </h3>
                </div>
                <div style={{ ...s.textDisplay, direction: isRtl ? 'rtl' : 'ltr' }}>
                  {renderHighlightedText}
                </div>
              </div>

              {/* RIGHT: Unknown Words */}
              <div>
                <div style={s.panelHeader}>
                  <h3 style={{ fontSize: 13, fontWeight: 700, color: 'var(--text-secondary)', textTransform: 'uppercase', letterSpacing: '0.5px' }}>
                    Words to Learn ({unknownEntries.length})
                  </h3>
                  {unknownEntries.length > 0 && (
                    <button style={s.btnPink} onClick={addAllToVocab}>
                      Add All to My Words
                    </button>
                  )}
                </div>
                <div style={s.wordList}>
                  {unknownEntries.length === 0 ? (
                    <div style={{ padding: 40, textAlign: 'center', color: 'var(--text-dim)' }}>
                      You know all the words!
                    </div>
                  ) : (
                    unknownEntries.map(entry => (
                      <div
                        key={entry.lower}
                        ref={el => { wordRefs.current[entry.lower] = el }}
                        style={s.wordItem}
                      >
                        <span style={{ fontWeight: 600, minWidth: 70, fontSize: 14 }}>
                          {entry.word}
                        </span>
                        <span style={s.freq}>{entry.frequency}x</span>
                        <input
                          ref={el => { translationRefs.current[entry.lower] = el }}
                          style={s.translationInput}
                          placeholder={translatingWord === entry.lower ? 'translating...' : 'translation'}
                          value={entry.translation}
                          onChange={e => updateTranslation(entry.lower, e.target.value)}
                          onKeyDown={e => {
                            if (e.key === 'Enter') {
                              e.preventDefault()
                              focusNextTranslation(entry.lower)
                            }
                          }}
                        />
                        {hubAvailable && !entry.translation && (
                          <button
                            style={{ ...s.btnSmall, fontSize: 11, padding: '3px 6px' }}
                            onClick={() => aiTranslateWord(entry.lower)}
                            title="AI translate"
                          >
                            AI
                          </button>
                        )}
                        <button
                          style={s.btnGreen}
                          onClick={() => markKnown(entry.lower)}
                          title="Add to My Words"
                        >
                          + Add
                        </button>
                      </div>
                    ))
                  )}
                </div>

                {/* Toolbar */}
                <div style={s.toolbar}>
                  <button style={s.btnSecondary} onClick={exportList}>
                    Export List
                  </button>
                  <button
                    style={{ ...s.btnPrimary, fontSize: 13, padding: '8px 16px' }}
                    onClick={saveSession}
                  >
                    Save Session
                  </button>
                </div>
              </div>
            </div>

            {/* Tutor toggle button */}
            {hubAvailable && !chatOpen && readState === 'analysis' && (
              <button
                style={s.tutorToggle}
                onClick={() => setChatOpen(true)}
              >
                Ask Tutor
              </button>
            )}

            {/* Tutor Chat Panel */}
            <AnimatePresence>
              {chatOpen && (
                <motion.div
                  className="tutor-panel"
                  initial={{ y: 400, opacity: 0 }}
                  animate={{ y: 0, opacity: 1 }}
                  exit={{ y: 400, opacity: 0 }}
                  transition={{ type: 'spring', damping: 25, stiffness: 300 }}
                  style={s.chatPanel}
                >
                  <div style={s.chatHeader} onClick={() => setChatOpen(false)}>
                    <span style={{ fontWeight: 600, fontSize: 14 }}>
                      AI Tutor
                    </span>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      {!hubAvailable && (
                        <span style={{ fontSize: 11, color: 'var(--incorrect)' }}>Offline</span>
                      )}
                      <button style={{ ...s.btnSmall, border: 'none' }}>
                        &darr;
                      </button>
                    </div>
                  </div>

                  <div style={s.chatMessages}>
                    {chatMessages.length === 0 && (
                      <div style={{ textAlign: 'center', color: 'var(--text-dim)', fontSize: 13, padding: 20 }}>
                        Ask me about any word, sentence, or grammar in the text.
                      </div>
                    )}
                    {chatMessages.map((msg, i) => (
                      <div key={i} style={msg.role === 'user' ? s.msgUser : s.msgTutor}>
                        {msg.text}
                      </div>
                    ))}
                    {chatLoading && (
                      <div style={{ ...s.msgTutor, opacity: 0.6 }}>Thinking...</div>
                    )}
                    <div ref={chatEndRef} />
                  </div>

                  <div style={s.chatInputRow}>
                    <input
                      style={{ flex: 1, fontSize: 14, width: 'auto' }}
                      placeholder={hubAvailable ? 'Ask about the text...' : 'AI backend offline'}
                      value={chatInput}
                      onChange={e => setChatInput(e.target.value)}
                      onKeyDown={e => e.key === 'Enter' && sendChat()}
                      disabled={!hubAvailable}
                    />
                    <button
                      style={{
                        ...s.btnPrimary,
                        padding: '8px 16px',
                        opacity: chatInput.trim() && hubAvailable ? 1 : 0.4,
                        width: 'auto',
                      }}
                      onClick={sendChat}
                      disabled={!chatInput.trim() || !hubAvailable}
                    >
                      Send
                    </button>
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}

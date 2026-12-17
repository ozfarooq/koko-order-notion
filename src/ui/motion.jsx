import { motion, MotionConfig } from 'framer-motion'

// Shared motion language: short, soft, and switched off for "reduce motion" users (reducedMotion="user")
export const ease = [0.22, 1, 0.36, 1]

export function MotionProvider({ children }) {
  return <MotionConfig reducedMotion="user" transition={{ duration: 0.28, ease }}>{children}</MotionConfig>
}

// Lists: children stagger in
export const listParent = { hidden: {}, show: { transition: { staggerChildren: 0.035 } } }
export const listItem = {
  hidden: { opacity: 0, y: 6 },
  show: { opacity: 1, y: 0, transition: { duration: 0.25, ease } },
}

export { motion }

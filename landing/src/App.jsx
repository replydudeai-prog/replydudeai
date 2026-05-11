import { useEffect } from 'react'
import WalletProviders from './components/WalletProviders'
import WalletSign from './components/WalletSign'
import Terms from './components/Terms'
import Privacy from './components/Privacy'
import BuyCredits from './components/BuyCredits'
import Nav from './components/Nav'
import Hero from './components/Hero'
import Timeline from './components/Timeline'
import Features from './components/Features'
import HowItWorks from './components/HowItWorks'
import Platforms from './components/Platforms'
import AiEngine from './components/AiEngine'
import Comparison from './components/Comparison'
import Trending from './components/Trending'
import CTA from './components/CTA'
import Footer from './components/Footer'
import { initAnimations } from './animations'

export default function App() {
  const path = window.location.pathname
  // If URL has ?s= param, show wallet signing page
  const _params = new URLSearchParams(window.location.search)
  const walletSession = _params.get('s')
  const walletMode = _params.get('mode')
  if (walletSession) return <WalletProviders><WalletSign sessionId={walletSession} mode={walletMode} /></WalletProviders>
  if (path === '/terms') return <><Nav /><Terms /><Footer /></>
  if (path === '/privacy') return <><Nav /><Privacy /><Footer /></>
  if (path === '/buy') return <WalletProviders><BuyCredits /></WalletProviders>
  useEffect(() => {
    // Small delay to ensure DOM is ready
    const timer = setTimeout(() => initAnimations(), 100)
    return () => clearTimeout(timer)
  }, [])

  // Smooth scroll for anchor links
  useEffect(() => {
    const handler = (e) => {
      const href = e.target.closest('a')?.getAttribute('href')
      if (href?.startsWith('#')) {
        e.preventDefault()
        document.querySelector(href)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
      }
    }
    document.addEventListener('click', handler)
    return () => document.removeEventListener('click', handler)
  }, [])

  return (
    <>
      <Nav />
      <Hero />
      <Timeline />
      <Features />
      <HowItWorks />
      <Trending />
      <AiEngine />
      <Platforms />
      <Comparison />
      <CTA />
      <Footer />
    </>
  )
}

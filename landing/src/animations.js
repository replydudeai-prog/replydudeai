import gsap from 'gsap'
import { ScrollTrigger } from 'gsap/ScrollTrigger'

gsap.registerPlugin(ScrollTrigger)

export function initAnimations() {
  // ── Hero section ──────────────────────────────────────────────
  gsap.from('.hero-text', {
    opacity: 0, y: 40, duration: 1, ease: 'power3.out',
  })
  gsap.from('.hero-visual', {
    opacity: 0, x: 60, duration: 1.2, delay: 0.3, ease: 'power3.out',
  })
  // Stagger the replies appearing
  gsap.from('.x-reply', {
    opacity: 0, y: 20, duration: 0.6, stagger: 0.2, delay: 0.8, ease: 'power2.out',
  })
  // The missed reply pulses in
  gsap.from('.x-reply-missed', {
    scale: 0.95, duration: 0.8, delay: 1.6, ease: 'elastic.out(1, 0.5)',
  })

  // ── Solution section ──────────────────────────────────────────
  gsap.from('.solution-content', {
    scrollTrigger: { trigger: '.solution', start: 'top 80%' },
    opacity: 0, y: 50, duration: 0.8, ease: 'power3.out',
  })
  gsap.from('.sol-stat', {
    scrollTrigger: { trigger: '.solution-stats', start: 'top 85%' },
    opacity: 0, y: 30, duration: 0.6, stagger: 0.15, ease: 'power2.out',
  })

  // ── Contrast cards ────────────────────────────────────────────
  gsap.from('.contrast-low', {
    scrollTrigger: { trigger: '.contrast-section', start: 'top 75%' },
    opacity: 0, x: -40, duration: 0.8, ease: 'power3.out',
  })
  gsap.from('.contrast-high', {
    scrollTrigger: { trigger: '.contrast-section', start: 'top 75%' },
    opacity: 0, x: 40, duration: 0.8, delay: 0.2, ease: 'power3.out',
  })
  // Bars animate their width
  gsap.from('.contrast-fill-low', {
    scrollTrigger: { trigger: '.contrast-section', start: 'top 70%' },
    width: 0, duration: 1, delay: 0.5, ease: 'power2.out',
  })
  gsap.from('.contrast-fill-high', {
    scrollTrigger: { trigger: '.contrast-section', start: 'top 70%' },
    width: 0, duration: 1.2, delay: 0.7, ease: 'power2.out',
  })

  // ── Feature blocks ────────────────────────────────────────────
  document.querySelectorAll('.feature-block').forEach((block) => {
    const isReverse = block.classList.contains('feature-reverse')
    gsap.from(block.querySelector('.feature-text'), {
      scrollTrigger: { trigger: block, start: 'top 80%' },
      opacity: 0, x: isReverse ? 40 : -40, duration: 0.8, ease: 'power3.out',
    })
    gsap.from(block.querySelector('.feature-visual'), {
      scrollTrigger: { trigger: block, start: 'top 80%' },
      opacity: 0, x: isReverse ? -40 : 40, duration: 0.8, delay: 0.15, ease: 'power3.out',
    })
  })

  // ── How it works steps ────────────────────────────────────────
  document.querySelectorAll('.how-step').forEach((step, i) => {
    gsap.from(step, {
      scrollTrigger: { trigger: step, start: 'top 85%' },
      opacity: 0, y: 30, duration: 0.7, delay: i * 0.1, ease: 'power2.out',
    })
  })
  // Animate the connector lines growing
  gsap.from('.how-connector', {
    scrollTrigger: { trigger: '.how-timeline', start: 'top 80%' },
    scaleY: 0, transformOrigin: 'top', duration: 0.6, stagger: 0.2, ease: 'power2.out',
  })

  // ── Trending chips ────────────────────────────────────────────
  gsap.from('.trend-chip', {
    scrollTrigger: { trigger: '.trending-section', start: 'top 80%' },
    opacity: 0, scale: 0.8, duration: 0.4, stagger: 0.05, ease: 'back.out(2)',
  })

  // ── AI logos ──────────────────────────────────────────────────
  gsap.from('.ai-logo-card', {
    scrollTrigger: { trigger: '.ai-section', start: 'top 80%' },
    opacity: 0, y: 30, duration: 0.6, stagger: 0.1, ease: 'power2.out',
  })

  // ── Comparison table rows ─────────────────────────────────────
  gsap.from('.compare-row:not(.compare-header)', {
    scrollTrigger: { trigger: '.compare-table', start: 'top 80%' },
    opacity: 0, x: -20, duration: 0.5, stagger: 0.08, ease: 'power2.out',
  })

  // ── Platform chips ────────────────────────────────────────────
  gsap.from('.platform-chip', {
    scrollTrigger: { trigger: '.platforms-section', start: 'top 85%' },
    opacity: 0, y: 20, duration: 0.5, stagger: 0.08, ease: 'power2.out',
  })

  // ── CTA ───────────────────────────────────────────────────────
  gsap.from('.cta-box', {
    scrollTrigger: { trigger: '.cta-section', start: 'top 80%' },
    opacity: 0, y: 40, duration: 0.8, ease: 'power3.out',
  })

  // ── Mock chart bars grow ──────────────────────────────────────
  gsap.from('.mock-chart-bar', {
    scrollTrigger: { trigger: '.mock-chart-bars', start: 'top 85%' },
    scaleY: 0, transformOrigin: 'bottom', duration: 0.8, stagger: 0.08, ease: 'power2.out',
  })
  // Count up the chart stat numbers
  document.querySelectorAll('.mock-chart-num').forEach(el => {
    const text = el.textContent.trim()
    const isPlus = text.startsWith('+')
    const num = parseInt(text.replace(/[^0-9]/g, '')) || 0
    const obj = { val: 0 }
    gsap.to(obj, {
      scrollTrigger: { trigger: el, start: 'top 90%' },
      val: num, duration: 1.2, ease: 'power2.out',
      onUpdate: () => {
        const v = Math.round(obj.val).toLocaleString()
        el.textContent = isPlus ? `+${v}` : v
      }
    })
  })

  // ── Number count-up for contrast metrics ──────────────────────
  document.querySelectorAll('.contrast-num').forEach(el => {
    const target = parseInt(el.textContent.replace(/[^0-9]/g, '')) || 0
    const obj = { val: 0 }
    gsap.to(obj, {
      scrollTrigger: { trigger: el, start: 'top 85%' },
      val: target, duration: 1.5, ease: 'power2.out',
      onUpdate: () => {
        el.textContent = '~' + Math.round(obj.val).toLocaleString()
      }
    })
  })
}

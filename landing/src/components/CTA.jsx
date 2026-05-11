export default function CTA() {
  return (
    <section className="cta-section" id="download">
      <div className="container">
        <div className="cta-box">
          <h2>Get ReplyDude</h2>
          <p className="cta-price">~$0.02 per comment · No subscription · Pay as you go</p>
          <div className="cta-buttons">
            <a href="https://api.ratadoo.com/api/download/windows" className="cta-btn-dl">
              <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor"><path d="M0 3.449L9.75 2.1v9.451H0m10.949-9.602L24 0v11.4H10.949M0 12.6h9.75v9.451L0 20.699M10.949 12.6H24V24l-12.9-1.801"/></svg>
              Windows
            </a>
            <a href="https://api.ratadoo.com/api/download/linux" className="cta-btn-dl">
              <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor"><path d="M12.504 0c-.155 0-.311.015-.466.047A4.85 4.85 0 008.2 3.04a4.84 4.84 0 00-.153 3.123c-3.79.183-6.2 2.186-7.09 4.268-.89 2.082-.67 4.608.75 6.404 1.42 1.796 3.98 2.884 7.09 2.884h8.7c2.42 0 4.59-.917 6.04-2.508 1.45-1.591 2.14-3.783 1.69-6.109-.45-2.326-2.19-4.395-4.86-5.24a5.53 5.53 0 00-1.09-3.86 5.53 5.53 0 00-3.37-2.257A5.54 5.54 0 0012.504 0z"/></svg>
              Linux
            </a>
          </div>
          <p className="cta-macos">macOS coming soon</p>
        </div>
      </div>
    </section>
  )
}

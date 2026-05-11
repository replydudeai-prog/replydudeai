const rows = [
  ['Reply speed', '30-60 minutes', '90 seconds'],
  ['Posts per day', '5-10', '50-100+'],
  ['Active hours', "While you're awake", '24/7'],
  ['Trending awareness', 'If you check', 'Auto-scraped'],
  ['Analytics', 'None', 'Full dashboard'],
  ['Time investment', '3+ hours/day', '5 min setup'],
]

export default function Comparison() {
  return (
    <section className="comparison-section">
      <div className="container">
        <h2 className="section-title">Manual replying vs ReplyDude</h2>
        <div className="compare-table reveal">
          <div className="compare-row compare-header">
            <div className="compare-cell" />
            <div className="compare-cell compare-manual">Manual</div>
            <div className="compare-cell compare-rd">ReplyDude</div>
          </div>
          {rows.map(([label, manual, rd], i) => (
            <div key={i} className="compare-row">
              <div className="compare-cell compare-label">{label}</div>
              <div className="compare-cell compare-manual">{manual}</div>
              <div className="compare-cell compare-rd compare-highlight">{rd}</div>
            </div>
          ))}
        </div>
        <div style={{textAlign:'center', marginTop: 24}}>
          <a href="#download" className="inline-cta" style={{justifyContent:'center'}}>Ditch the manual grind <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M5 12h14"/><path d="M12 5l7 7-7 7"/></svg></a>
        </div>
      </div>
    </section>
  )
}

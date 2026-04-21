export function OperatorCard() {
  return (
    <section className="card card-operator" data-card="operator">
      <div className="card-head">
        <span className="card-no">01</span>
        <span className="card-label">OPERATOR</span>
        <span className="card-status" data-status="online">
          ONLINE
        </span>
      </div>
      <div className="operator-body">
        <div className="operator-avatar" aria-hidden="true">
          <span>SJ</span>
        </div>
        <div className="operator-meta">
          <h2 className="operator-name">
            Shubham <em>Jain</em>
          </h2>
          <p className="operator-role">Engineer · OptionX</p>
          <dl className="operator-stats">
            <div>
              <dt>FOCUS</dt>
              <dd>DEEP WORK</dd>
            </div>
            <div>
              <dt>STATUS</dt>
              <dd>DND</dd>
            </div>
          </dl>
        </div>
      </div>
    </section>
  )
}

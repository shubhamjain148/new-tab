import { useQuery } from "@tanstack/react-query"
import { api, type PR, type PrsRepo } from "@/lib/api"
import { cacheLabel, relativeAge } from "@/lib/format"

function PrRow({ pr, showAuthor }: { pr: PR; showAuthor?: boolean }) {
  const age = relativeAge(pr.updatedAt || pr.createdAt)
  const labels = (pr.labels ?? []).slice(0, 2)
  return (
    <a className="pr" href={pr.url} target="_blank" rel="noopener noreferrer">
      <span className="pr-num">#{pr.number}</span>
      <span className="pr-title">{pr.title}</span>
      <span className="pr-meta">{age}</span>
      <span className="pr-sub">
        {pr.isDraft ? <span className="pill pill-draft">draft</span> : null}
        {labels.map((l) => (
          <span key={l.name} className="pill">
            {l.name}
          </span>
        ))}
        {showAuthor && pr.author?.login ? (
          <span className="pill">@{pr.author.login}</span>
        ) : null}
      </span>
    </a>
  )
}

function RepoSection({ repo }: { repo: PrsRepo }) {
  const mine = repo.mine ?? []
  const review = repo.review ?? []
  const hasAny = mine.length + review.length > 0
  return (
    <div className="prs-repo">
      <div className="prs-repo-head">
        <span className="repo-name">{repo.short || repo.repo}</span>
        <span className="repo-count">{mine.length + review.length} open</span>
      </div>
      {repo.error ? (
        <p className="error">GH ERROR · {repo.error.slice(0, 140)}</p>
      ) : null}
      {mine.length > 0 ? (
        <>
          <p className="prs-subhead">Mine · {mine.length}</p>
          {mine.map((pr) => (
            <PrRow key={pr.url} pr={pr} />
          ))}
        </>
      ) : null}
      {review.length > 0 ? (
        <>
          <p className="prs-subhead">For my review · {review.length}</p>
          {review.map((pr) => (
            <PrRow key={pr.url} pr={pr} showAuthor />
          ))}
        </>
      ) : null}
      {!hasAny && !repo.error ? (
        <p className="placeholder">Queue is clear.</p>
      ) : null}
    </div>
  )
}

export function PrsCard() {
  const { data, isError, error } = useQuery({
    queryKey: ["prs"],
    queryFn: api.prs,
  })

  const repos = data?.repos ?? []
  const totalOpen = repos.reduce(
    (n, r) => n + (r.mine?.length ?? 0) + (r.review?.length ?? 0),
    0
  )
  const status = isError
    ? "OFFLINE"
    : data
      ? `${totalOpen} OPEN · ${cacheLabel(data._cache)}`
      : "—"

  return (
    <section className="card card-prs" data-card="prs">
      <div className="card-head">
        <span className="card-no">04</span>
        <span className="card-label">PULL REQUESTS</span>
        <span className="card-status">{status}</span>
      </div>
      <div className="prs-body">
        {isError ? (
          <p className="error">
            PRs UNAVAILABLE · {(error as Error)?.message}
            <span className="error-hint">
              Is the server running and is <code>gh</code> authenticated?
            </span>
          </p>
        ) : !data ? (
          <p className="placeholder">Loading PRs …</p>
        ) : repos.length === 0 ? (
          <p className="placeholder">No repositories configured.</p>
        ) : (
          repos.map((repo) => <RepoSection key={repo.repo} repo={repo} />)
        )}
      </div>
    </section>
  )
}

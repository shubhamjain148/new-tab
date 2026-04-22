import { useMemo } from "react"
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query"
import {
  DndContext,
  PointerSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
} from "@dnd-kit/core"
import {
  SortableContext,
  useSortable,
  rectSortingStrategy,
  arrayMove,
} from "@dnd-kit/sortable"
import { CSS } from "@dnd-kit/utilities"

import { dashboardApi, type WidgetLayoutEntry } from "@/lib/api"
import { widgetRegistry, widgetIds, type WidgetDef } from "@/widgets"
import { useDashboardStore } from "@/stores/dashboard"

/** Fallback layout derived from the registry. Used when the server endpoint
 *  is unreachable (old server, offline, etc.) so the page still renders. */
function fallbackLayout(): WidgetLayoutEntry[] {
  return widgetIds.map((id, i) => ({
    widget_id: id,
    visible: widgetRegistry[id].status === "stable",
    position: i,
    config: {},
  }))
}

function resolvedLayout(layout: WidgetLayoutEntry[] | undefined): WidgetLayoutEntry[] {
  if (!layout || layout.length === 0) return fallbackLayout()
  // Filter to known widget ids so a stale server layout can't render orphans.
  return layout.filter((e) => widgetRegistry[e.widget_id])
}

export function Dashboard() {
  const qc = useQueryClient()
  const editMode = useDashboardStore((s) => s.editMode)
  const galleryOpen = useDashboardStore((s) => s.galleryOpen)
  const setGalleryOpen = useDashboardStore((s) => s.setGalleryOpen)

  const { data, isError } = useQuery({
    queryKey: ["dashboard-layout"],
    queryFn: dashboardApi.getLayout,
    staleTime: Infinity,
    retry: 0,
  })

  const layout = resolvedLayout(data?.layout)
  const serverMissing = isError

  const visible = useMemo(
    () =>
      layout
        .filter((e) => e.visible)
        .slice()
        .sort((a, b) => a.position - b.position),
    [layout]
  )

  const hidden = useMemo(() => {
    const known = new Set(widgetIds)
    const inLayout = new Set(layout.map((e) => e.widget_id))
    const hiddenFromLayout = layout.filter((e) => !e.visible)
    // Any known widget missing from the layout is treated as hidden too.
    const missing = [...known]
      .filter((id) => !inLayout.has(id))
      .map<WidgetLayoutEntry>((id) => ({
        widget_id: id,
        visible: false,
        position: 999,
        config: {},
      }))
    return [...hiddenFromLayout, ...missing]
  }, [layout])

  const reorderMutation = useMutation({
    mutationFn: (next: WidgetLayoutEntry[]) => dashboardApi.putLayout(next),
    onMutate: async (next) => {
      await qc.cancelQueries({ queryKey: ["dashboard-layout"] })
      qc.setQueryData(["dashboard-layout"], { layout: next })
    },
    onSettled: () => qc.invalidateQueries({ queryKey: ["dashboard-layout"] }),
  })

  const patchMutation = useMutation({
    mutationFn: ({
      id,
      patch,
    }: {
      id: string
      patch: { visible?: boolean; position?: number }
    }) => dashboardApi.patchWidget(id, patch),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["dashboard-layout"] }),
  })

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } })
  )

  function onDragEnd(e: DragEndEvent) {
    const activeId = String(e.active.id)
    const overId = e.over?.id ? String(e.over.id) : null
    if (!overId || activeId === overId) return

    const ids = visible.map((v) => v.widget_id)
    const from = ids.indexOf(activeId)
    const to = ids.indexOf(overId)
    if (from < 0 || to < 0) return

    const reordered = arrayMove(visible, from, to).map((entry, i) => ({
      ...entry,
      position: i,
    }))
    // Preserve hidden entries in the full layout we send back.
    const rest = layout.filter((l) => !l.visible)
    reorderMutation.mutate([...reordered, ...rest])
  }

  function hideWidget(id: string) {
    patchMutation.mutate({ id, patch: { visible: false } })
  }

  function addWidget(id: string) {
    const nextPosition = visible.length
    patchMutation.mutate({
      id,
      patch: { visible: true, position: nextPosition },
    })
  }

  return (
    <>
      {serverMissing ? (
        <div className="widget-banner" role="status">
          <span className="widget-banner-dot" aria-hidden="true"></span>
          <span>
            Server missing the <code>/api/dashboard/layout</code> endpoint — showing
            defaults. Restart the Bun server (or relaunch New&nbsp;Tab Helper.app)
            so edit-mode changes can persist.
          </span>
        </div>
      ) : null}
      <div className="widget-grid" data-edit-mode={editMode || undefined}>
        <DndContext sensors={sensors} onDragEnd={onDragEnd}>
          <SortableContext
            items={visible.map((v) => v.widget_id)}
            strategy={rectSortingStrategy}
          >
            {visible.map((entry) => {
              const def = widgetRegistry[entry.widget_id]
              if (!def) return null
              return (
                <SortableWidget
                  key={entry.widget_id}
                  entry={entry}
                  def={def}
                  editMode={editMode}
                  onHide={() => hideWidget(entry.widget_id)}
                />
              )
            })}
          </SortableContext>
        </DndContext>

        {editMode ? (
          <button
            className="widget widget-add"
            type="button"
            onClick={() => setGalleryOpen(true)}
            aria-label="Add widget"
          >
            <span className="widget-add-plus" aria-hidden="true">
              +
            </span>
            <span className="widget-add-label">Add widget</span>
          </button>
        ) : null}
      </div>

      {galleryOpen ? (
        <WidgetGallery
          hidden={hidden}
          onAdd={(id) => {
            addWidget(id)
            setGalleryOpen(false)
          }}
          onClose={() => setGalleryOpen(false)}
        />
      ) : null}
    </>
  )
}

function SortableWidget({
  entry,
  def,
  editMode,
  onHide,
}: {
  entry: WidgetLayoutEntry
  def: WidgetDef
  editMode: boolean
  onHide: () => void
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } =
    useSortable({ id: entry.widget_id, disabled: !editMode })

  const style: React.CSSProperties = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.6 : 1,
  }

  const Widget = def.component

  return (
    <div
      ref={setNodeRef}
      style={style}
      className="widget"
      data-size={def.defaultSize}
      data-widget-id={entry.widget_id}
    >
      {editMode ? (
        <div className="widget-edit-chrome" {...attributes} {...listeners}>
          <span className="widget-edit-grip" aria-hidden="true">⋮⋮</span>
          <span className="widget-edit-title">{def.title}</span>
          <button
            type="button"
            className="widget-edit-hide"
            aria-label={`Hide ${def.title}`}
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation()
              onHide()
            }}
          >
            ×
          </button>
        </div>
      ) : null}
      <Widget />
    </div>
  )
}

function WidgetGallery({
  hidden,
  onAdd,
  onClose,
}: {
  hidden: WidgetLayoutEntry[]
  onAdd: (id: string) => void
  onClose: () => void
}) {
  return (
    <div className="widget-gallery-backdrop" onClick={onClose}>
      <aside
        className="widget-gallery"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
      >
        <header className="widget-gallery-head">
          <span className="pane-no">ADD</span>
          <span className="pane-label">WIDGET GALLERY</span>
          <button
            type="button"
            className="mini-btn"
            onClick={onClose}
            aria-label="Close"
          >
            ×
          </button>
        </header>
        <div className="widget-gallery-list">
          {hidden.length === 0 ? (
            <p className="placeholder">Nothing left to add — every widget is already on the dashboard.</p>
          ) : (
            hidden.map((entry) => {
              const def = widgetRegistry[entry.widget_id]
              if (!def) return null
              return (
                <button
                  key={entry.widget_id}
                  type="button"
                  className="gallery-card"
                  data-status={def.status}
                  onClick={() => onAdd(entry.widget_id)}
                >
                  <span className="gallery-card-no">{def.paneNo}</span>
                  <span className="gallery-card-body">
                    <span className="gallery-card-title">{def.title}</span>
                    <span className="gallery-card-desc">{def.description}</span>
                  </span>
                  <span className={`gallery-card-status status-${def.status}`}>
                    {def.status === "coming-soon" ? "SOON" : def.status.toUpperCase()}
                  </span>
                </button>
              )
            })
          )}
        </div>
      </aside>
    </div>
  )
}

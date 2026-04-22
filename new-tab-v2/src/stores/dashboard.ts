import { create } from "zustand"

type DashboardUI = {
  editMode: boolean
  galleryOpen: boolean
  setEditMode: (v: boolean) => void
  toggleEditMode: () => void
  setGalleryOpen: (v: boolean) => void
}

export const useDashboardStore = create<DashboardUI>((set) => ({
  editMode: false,
  galleryOpen: false,
  setEditMode: (v) =>
    set((s) => ({
      editMode: v,
      galleryOpen: v ? s.galleryOpen : false,
    })),
  toggleEditMode: () =>
    set((s) => ({
      editMode: !s.editMode,
      galleryOpen: s.editMode ? false : s.galleryOpen,
    })),
  setGalleryOpen: (v) => set({ galleryOpen: v }),
}))

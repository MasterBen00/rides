import { createRouter, createWebHistory } from 'vue-router'

export const router = createRouter({
  history: createWebHistory(),
  routes: [
    { path: '/', name: 'index', component: () => import('./pages/IndexPage.vue') },
    { path: '/r/:slug', name: 'story', component: () => import('./pages/StoryPage.vue') },
    { path: '/embed/:slug', name: 'embed', component: () => import('./pages/EmbedPage.vue'), meta: { bare: true } },
    { path: '/admin', name: 'admin', component: () => import('./pages/AdminPage.vue'), meta: { title: 'Owner · Rides' } },
    { path: '/admin/rides/:id', name: 'editor', component: () => import('./pages/RideEditor.vue'), meta: { title: 'Edit ride · Rides' } },
    { path: '/:pathMatch(.*)*', name: 'notfound', component: () => import('./pages/NotFound.vue') },
  ],
  scrollBehavior(to, _from, saved) {
    if (saved) return saved
    if (to.hash) return { el: to.hash }
    return { top: 0 }
  },
})

router.afterEach((to) => {
  if (typeof to.meta.title === 'string') document.title = to.meta.title
})

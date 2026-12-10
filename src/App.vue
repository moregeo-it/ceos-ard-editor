<template>
  <v-app id="app">
    <router-view />

    <!-- Global Snackbar -->
    <v-snackbar
      v-model="notificationsStore.show"
      :color="snackbarColor"
      :timeout="notificationsStore.timeout"
      location="bottom end"
      multi-line
    >
      {{ notificationsStore.message }}
      <template v-slot:actions>
        <v-btn color="white" variant="outlined" @click="notificationsStore.hide()"> Close </v-btn>
      </template>
    </v-snackbar>

    <DialogControl ref="dialogs" />
  </v-app>
</template>

<script>
import { useNotificationsStore } from '@/stores/notifications';
import { useAuthStore } from '@/stores/auth';
import { useRealtimeStore } from '@/stores/realtime';
import DialogControl from '@/components/DialogControl.vue';

export default {
  name: 'App',

  components: {
    DialogControl,
  },

  computed: {
    notificationsStore() {
      return useNotificationsStore();
    },

    authStore() {
      return useAuthStore();
    },

    realtimeStore() {
      return useRealtimeStore();
    },

    snackbarColor() {
      const colors = {
        success: 'success',
        error: 'error',
        warning: 'warning',
        info: 'info',
      };
      return colors[this.notificationsStore.type] || 'info';
    },
  },

  watch: {
    'authStore.isPendingReauth'(needsReauth) {
      if (needsReauth) {
        // An error shown just before is most likely this session ending
        if (this.notificationsStore.type === 'error') {
          this.notificationsStore.hide();
        }
        this.openDialog('ReauthenticationDialog', {
          show: true,
        });
      } else {
        this.closeDialog('ReauthenticationDialog');
        // Reauth completed - revive the realtime streams that stalled waiting for a fresh token
        this.realtimeStore.resumeIfStalled();
      }
    },

    'authStore.userId': {
      immediate: true,
      handler(userId) {
        this.realtimeStore.connectUser(userId);
      },
    },

    'authStore.isAuthenticated'(isAuthenticated) {
      // When user logs out, close all dialogs to prevent them showing on landing page
      if (!isAuthenticated) {
        this.closeAllDialogs();
      }
    },
  },

  methods: {
    // Returns a callback to close the dialog
    openDialog(component, props = {}, events = {}) {
      if (this.$refs.dialogs) {
        return this.$refs.dialogs.open(component, props, events);
      }
    },
    closeDialog(component) {
      if (this.$refs.dialogs) {
        this.$refs.dialogs.close(component);
      }
    },
    closeAllDialogs() {
      if (this.$refs.dialogs) {
        this.$refs.dialogs.closeAll();
      }
    },
  },
};
</script>

<style>
:root {
  --ceos-primary: #3e5265;
  --ceos-highlight: rgba(255, 213, 79, 0.35);
}
#app,
#app > * {
  height: 100vh !important;
}
.main-with-header {
  height: calc(100vh - var(--v-layout-top)) !important;
}
.text-subtle {
  color: rgba(0, 0, 0, 0.6);
}
/* Vuetify fades disabled fields to 38%, which is hard to read; keep them inactive but legible.
   One class more specific than Vuetify's rules, so it wins regardless of stylesheet order. */
.v-input--disabled .v-field--disabled,
.v-input.v-input--disabled .v-input__details {
  opacity: 0.6;
}

a {
  color: var(--ceos-primary);
  text-decoration: none;
}
a:hover {
  color: var(--v-theme-on-surface-light);
  text-decoration: none;
}

/* Search matches, see utils/highlight.js */
::highlight(comments-search),
::highlight(files-search) {
  background-color: var(--ceos-highlight);
  color: inherit;
}

@media (prefers-color-scheme: dark) {
  :root {
    --ceos-highlight: rgba(255, 213, 79, 0.2);
  }
  .text-subtle {
    color: rgba(255, 255, 255, 0.6);
  }
}
</style>

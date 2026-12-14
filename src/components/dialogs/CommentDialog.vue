<template>
  <v-dialog v-model="show" :max-width="sizes.medium">
    <v-form @submit.prevent="submit">
      <v-card>
        <v-card-title>{{ title }}</v-card-title>
        <v-card-subtitle><FilePath :path="path" /></v-card-subtitle>
        <v-card-text>
          <blockquote v-if="quote" class="comment-quote text-body-2 mb-3">
            <span class="comment-quote-text">{{ shortQuote }}</span>
          </blockquote>
          <v-alert
            v-if="conflict"
            type="warning"
            variant="tonal"
            density="compact"
            class="mb-3"
            :text="conflict"
          >
            <template #append>
              <v-btn size="small" variant="text" @click="reload">Reload file</v-btn>
            </template>
          </v-alert>
          <v-textarea
            v-model="text"
            label="Comment"
            :readonly="accepting"
            hint="Markdown is supported."
            persistent-hint
            auto-grow
            rows="3"
            :counter="maxLength"
            variant="outlined"
            autofocus
            @keydown.enter.ctrl.prevent="submit"
            @keydown.enter.meta.prevent="submit"
          >
            <template #message="{ message }">
              <span class="comment-hint">
                {{ message }} Press
                <v-hotkey keys="cmd+enter" display-mode="text" inline />
                to send.
              </span>
            </template>
          </v-textarea>
        </v-card-text>
        <v-card-actions>
          <v-spacer />
          <v-btn @click="reject">Cancel</v-btn>
          <v-btn
            color="primary"
            type="submit"
            variant="elevated"
            :loading="accepting"
            :disabled="!isValid"
          >
            Comment
          </v-btn>
        </v-card-actions>
      </v-card>
    </v-form>
  </v-dialog>
</template>

<script>
import DialogMixin from '@/components/DialogMixin';
import FilePath from '@/components/FilePath.vue';
import { shortenQuote } from '@/utils/comments';

export default {
  name: 'CommentDialog',
  mixins: [DialogMixin],
  components: {
    FilePath,
  },
  props: {
    path: {
      type: String,
      required: true,
    },
    title: {
      type: String,
      required: true,
    },
    // The selected text the comment is on
    quote: {
      type: String,
      default: null,
    },
    // A draft of the comment
    body: {
      type: String,
      default: '',
    },
    // Reload the file, keeping the comment, when the text was selected in an older version
    onReload: {
      type: Function,
      default: null,
    },
  },
  data() {
    return {
      text: this.body,
      maxLength: 10000,
      // Why the server refused the selection, as the file changed since it was loaded
      conflict: null,
    };
  },
  computed: {
    shortQuote() {
      return shortenQuote(this.quote);
    },
    isValid() {
      const length = this.text.trim().length;
      return length > 0 && length <= this.maxLength;
    },
  },
  methods: {
    async submit() {
      if (!this.isValid || this.accepting) {
        return;
      }
      this.accepting = true;
      try {
        await this.onAcceptance(this.text.trim());
        this.$emit('accept');
        this.show = false;
      } catch (error) {
        if (error.status === 409 && this.onReload) {
          this.conflict = error.message;
        } else {
          this.notifications.error(error.message);
        }
      } finally {
        this.accepting = false;
      }
    },
    reload() {
      this.onReload(this.text.trim());
      this.show = false;
    },
  },
};
</script>

<style scoped>
.comment-quote {
  border-left: 3px solid #ffb300;
  padding: 2px 0 2px 10px;
  overflow-wrap: anywhere;
}
.comment-quote-text {
  white-space: pre-wrap;
}
/* Inline keys fit the line, and a hint's line is only 12px, as high as the keys' text: their background would cut it off */
.comment-hint {
  line-height: 18px;
}
</style>

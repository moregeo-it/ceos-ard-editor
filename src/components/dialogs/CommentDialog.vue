<template>
  <v-dialog v-model="show" :max-width="sizes.medium">
    <v-form @submit.prevent="submit">
      <v-card>
        <v-card-title>Comment on {{ fileName }}</v-card-title>
        <v-card-subtitle><FilePath :path="path" /></v-card-subtitle>
        <v-card-text>
          <blockquote v-if="quote" class="comment-quote text-body-2 mb-3">{{ quote }}</blockquote>
          <v-textarea
            v-model="body"
            label="Comment"
            :readonly="accepting"
            hint="Markdown is supported. Press Ctrl+Enter to send."
            persistent-hint
            auto-grow
            rows="3"
            :counter="maxLength"
            variant="outlined"
            autofocus
            @keydown.enter.ctrl.prevent="submit"
            @keydown.enter.meta.prevent="submit"
          />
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
    // The selected text the comment is on
    quote: {
      type: String,
      default: null,
    },
  },
  data() {
    return {
      body: '',
      maxLength: 10000,
    };
  },
  computed: {
    fileName() {
      return this.path.split('/').pop();
    },
    isValid() {
      const length = this.body.trim().length;
      return length > 0 && length <= this.maxLength;
    },
  },
  methods: {
    submit() {
      if (this.isValid && !this.accepting) {
        this.accept(this.body.trim());
      }
    },
  },
};
</script>

<style scoped>
.comment-quote {
  border-left: 3px solid #ffb300;
  padding: 2px 0 2px 10px;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  display: -webkit-box;
  -webkit-line-clamp: 4;
  line-clamp: 4;
  -webkit-box-orient: vertical;
  overflow: hidden;
}
</style>

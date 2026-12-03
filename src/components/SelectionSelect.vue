<template>
  <v-select
    :model-value="modelValue"
    :items="items"
    :label="label"
    :multiple="multiple"
    :chips="chips"
    :prepend-inner-icon="icon"
    item-title="title"
    item-value="id"
    variant="outlined"
    density="compact"
    @update:model-value="handleModelUpdate"
  >
    <template v-if="multipleSwitch" #prepend-item>
      <div class="multiple-switch">
        <v-switch
          :model-value="multiple"
          label="Select multiple"
          color="primary"
          density="compact"
          hide-details
          class="px-4"
          @update:model-value="$emit('update:multiple', !!$event)"
        />
        <v-divider />
      </div>
    </template>
    <template v-slot:item="{ props: itemProps, item }">
      <v-list-item v-bind="itemProps" :title="null">
        <template v-if="multipleSwitch && multiple" #prepend>
          <v-checkbox-btn
            :model-value="isSelected(item.value)"
            :disabled="isLocked(item.value)"
            :title="isLocked(item.value) ? 'At least one must stay selected' : undefined"
            :ripple="false"
            tabindex="-1"
          />
        </template>
        <v-list-item-title>
          <template v-if="item.props.title && item.props.title !== item.props.value">
            {{ item.props.value }}: {{ item.props.title }}
          </template>
          <template v-else>
            {{ item.props.value }}
          </template>
        </v-list-item-title>
      </v-list-item>
    </template>
    <template v-if="chips" v-slot:chip="{ item, props }">
      <v-chip v-bind="props" size="small">
        {{ item.props.value }}
      </v-chip>
    </template>
  </v-select>
</template>

<script>
import { mdiFileDocumentOutline } from '@mdi/js';

// Other v-select props and events (readonly, clearable, hint, update:menu, ...) fall through
export default {
  name: 'SelectionSelect',
  props: {
    modelValue: {
      type: [String, Array],
      default: null,
    },
    items: {
      type: Array,
      default: () => [],
    },
    label: {
      type: String,
      required: true,
    },
    multiple: {
      type: Boolean,
      default: false,
    },
    chips: {
      type: Boolean,
      default: false,
    },
    // Lets the user switch between picking one item and several, with at least one selected
    multipleSwitch: {
      type: Boolean,
      default: false,
    },
  },
  data() {
    return {
      icon: mdiFileDocumentOutline,
    };
  },
  emits: ['update:modelValue', 'update:multiple'],
  methods: {
    isSelected(value) {
      return Array.isArray(this.modelValue) && this.modelValue.includes(value);
    },
    isLocked(value) {
      return this.isSelected(value) && this.modelValue.length === 1;
    },
    handleModelUpdate(value) {
      // Deduplicate if array of strings
      let result = value;
      if (Array.isArray(value)) {
        result = [...new Set(value)];
        // The last selected item stays selected, so a preview can always be built
        if (this.multipleSwitch && result.length === 0) {
          return;
        }
      }
      this.$emit('update:modelValue', result);
    },
  },
};
</script>

<style scoped>
/* Stays visible while the list scrolls, e.g. to the selected items it opens at */
.multiple-switch {
  position: sticky;
  /* Also covers the list's top padding, so no items show above it */
  top: -8px;
  margin-top: -8px;
  padding-top: 8px;
  z-index: 1;
  background: rgb(var(--v-theme-surface));
}
</style>

<template>
  <v-select
    :model-value="selectValue"
    :items="items"
    :label="label"
    :multiple="isMultiple"
    :chips="multiple"
    :prepend-inner-icon="icon"
    item-title="title"
    item-value="id"
    variant="outlined"
    density="compact"
    @update:model-value="handleSelect"
    @update:menu="handleMenuToggle"
  >
    <template v-if="multiple" #prepend-item>
      <div class="multiple-switch">
        <v-switch
          :model-value="isMultiple"
          label="Select multiple"
          color="primary"
          density="compact"
          hide-details
          class="px-4"
          @update:model-value="setMultiple(!!$event)"
        />
        <v-divider />
      </div>
    </template>
    <template v-slot:item="{ props: itemProps, item }">
      <v-list-item v-bind="itemProps" :title="null">
        <template v-if="isMultiple" #prepend>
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
    <template v-if="multiple" v-slot:chip="{ item, props }">
      <v-chip v-bind="props" size="small">
        {{ item.props.value }}
      </v-chip>
    </template>
  </v-select>
</template>

<script>
import { mdiFileDocumentOutline } from '@mdi/js';

// Other v-select props and events (disabled, loading, hint, rules, ...) fall through
export default {
  name: 'SelectionSelect',
  props: {
    // Always a list, also when only one item can be selected
    modelValue: {
      type: Array,
      default: () => [],
    },
    items: {
      type: Array,
      default: () => [],
    },
    label: {
      type: String,
      required: true,
    },
    // Lets the user switch between picking one item and several, with at least one selected
    multiple: {
      type: Boolean,
      default: false,
    },
  },
  data() {
    return {
      icon: mdiFileDocumentOutline,
      menuOpen: false,
      // The "Select multiple" switch while the menu is open
      multipleOn: false,
      // The item picked last since the menu opened, kept when switching back to one
      lastPicked: null,
    };
  },
  emits: ['update:modelValue', 'update:menu'],
  computed: {
    // Not stored: with the menu closed, it follows whether several items are selected
    isMultiple() {
      if (!this.multiple) {
        return false;
      }
      return this.menuOpen ? this.multipleOn : this.modelValue.length > 1;
    },
    selectValue() {
      // An empty list stays as it is, as a changed value would show the "required" error when
      // only the switch is used
      return this.isMultiple || this.modelValue.length === 0 ? this.modelValue : this.modelValue[0];
    },
  },
  methods: {
    isSelected(value) {
      return this.modelValue.includes(value);
    },
    isLocked(value) {
      return this.isSelected(value) && this.modelValue.length === 1;
    },
    handleSelect(value) {
      if (!this.isMultiple) {
        if (value) {
          this.$emit('update:modelValue', [value]);
        }
        return;
      }
      const items = [...new Set(value)];
      // The last selected item stays selected, so a preview can always be built
      if (items.length === 0) {
        return;
      }
      this.lastPicked = items.find((item) => !this.isSelected(item)) ?? this.lastPicked;
      this.$emit('update:modelValue', items);
    },
    setMultiple(on) {
      this.multipleOn = on;
      if (this.modelValue.length === 0) {
        return;
      }
      if (on) {
        this.$emit('update:modelValue', [...this.modelValue]);
      } else {
        const kept = this.isSelected(this.lastPicked) ? this.lastPicked : this.modelValue[0];
        this.$emit('update:modelValue', [kept]);
      }
    },
    handleMenuToggle(open) {
      this.menuOpen = open;
      if (open) {
        this.lastPicked = null;
        this.multipleOn = this.modelValue.length > 1;
      }
      this.$emit('update:menu', open);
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

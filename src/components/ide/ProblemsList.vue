<template>
  <v-list density="compact">
    <template v-for="group in groups" :key="group.severity">
      <v-list-subheader>{{ group.title }}</v-list-subheader>
      <v-list-item
        v-for="(problem, index) in group.problems"
        :key="index"
        :link="!!problem.file"
        @click="open(problem)"
      >
        <template #prepend>
          <v-icon :icon="group.icon" :color="group.color" />
        </template>
        <v-list-item-title class="text-wrap text-body-2 text-high-emphasis">
          {{ problem.message }}
        </v-list-item-title>
        <v-list-item-subtitle v-if="location(problem)">{{
          location(problem)
        }}</v-list-item-subtitle>
      </v-list-item>
    </template>
  </v-list>
</template>

<script>
import { mdiAlertCircleOutline, mdiAlertOutline } from '@mdi/js';
import { useEditorStore } from '@/stores/editor';
import { useTypesStore } from '@/stores/types';
import { problemLocation, problemPath } from '@/utils/problems';

const plural = (count, word) => `${count} ${word}${count === 1 ? '' : 's'}`;

export default {
  name: 'ProblemsList',
  props: {
    problems: {
      type: Array,
      required: true,
    },
  },
  emits: ['open'],
  computed: {
    groups() {
      const errors = this.problems.filter((problem) => problem.severity === 'error');
      const warnings = this.problems.filter((problem) => problem.severity !== 'error');
      return [
        {
          severity: 'error',
          title: plural(errors.length, 'error'),
          icon: mdiAlertCircleOutline,
          color: 'error',
          problems: errors,
        },
        {
          severity: 'warning',
          title: plural(warnings.length, 'warning'),
          icon: mdiAlertOutline,
          color: 'warning',
          problems: warnings,
        },
      ].filter((group) => group.problems.length > 0);
    },
    pfsLabel() {
      return useTypesStore().currentType?.selection?.label ?? 'PFS';
    },
  },
  methods: {
    location(problem) {
      return problemLocation(problem, this.pfsLabel);
    },
    // At a line in the source code editor, as the visual editors have none
    open(problem) {
      if (!problem.file) {
        return;
      }
      this.$emit('open', problem);
      const position = problem.line ? { line: problem.line, column: problem.column } : null;
      useEditorStore()
        .show(problemPath(problem), !!position, position)
        .catch((error) => console.error('Error opening file in editor:', error));
    },
  },
};
</script>

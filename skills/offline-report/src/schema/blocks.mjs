import { FORMAT_PATTERN, FORMAT_NAMES } from '../shared/format.mjs';
import { LANGUAGES } from '../shared/highlight.mjs';
import { NODE_KINDS } from '../shared/icons.mjs';
import { REF_PATTERN } from '../shared/pointer.mjs';

export const STATUSES = ['neutral', 'info', 'success', 'warning', 'danger', 'inactive'];

const str = (description, extra = {}) => ({ type: 'string', description, ...extra });
const num = (description, extra = {}) => ({ type: 'number', description, ...extra });
const int = (description, extra = {}) => ({ type: 'integer', description, ...extra });
const bool = (description, fallback) => ({ type: 'boolean', description, ...(fallback === undefined ? {} : { default: fallback }) });
const oneOf = (description, values, extra = {}) => ({ type: 'string', description, enum: values, ...extra });
const list = (description, items, extra = {}) => ({ type: 'array', description, items, ...extra });
const object = (description, required, properties, extra = {}) => ({
  type: 'object', description, required, additionalProperties: false, properties, ...extra,
});

const ID = { pattern: '^[A-Za-z][\\w.-]*$', patternHint: 'ids start with a letter and use only letters, digits, "_", "-" and "."' };
const id = (description) => str(description, ID);
const ref = (description) =>
  str(description, { pattern: REF_PATTERN, patternHint: 'expected a data reference such as "dataset", "dataset#row-id" or "dataset#/json/pointer"' });
const format = str(`Value format, optionally with decimals ("usd:2"). One of: ${FORMAT_NAMES.join(', ')}. "percent" expects 0-100, "ratio" expects 0-1.`, {
  pattern: FORMAT_PATTERN, patternHint: `expected one of ${FORMAT_NAMES.join(', ')}, optionally followed by ":<decimals>"`,
});
const status = oneOf('Semantic state; drives color and always carries a text or icon cue.', STATUSES);
const markdown = (description) => str(`${description} Markdown.`);

const $defs = {
  payload: {
    description: 'Raw content for the inspector: a data reference, or an object giving "ref" or "text" plus presentation.',
    oneOf: [
      ref('Shorthand for {"ref": "..."}'),
      object('Payload with options. Give exactly one of "ref" and "text".', [], {
        ref: ref('Data reference to show.'),
        text: str('Literal content, for short snippets.'),
        title: str('Tab label. Defaults to the snippet title or the reference.'),
        lang: oneOf('Syntax highlighting. Defaults to the snippet language, or "json" for structured data.', LANGUAGES),
        lines: str('Lines to emphasise, for example "3-5,9".', { pattern: '^\\d+(-\\d+)?(,\\s*\\d+(-\\d+)?)*$', patternHint: 'expected line ranges like "3-5,9"' }),
      }),
    ],
  },
  step: object('One playthrough step.', ['title'], {
    title: str('Short, active headline for the step.', { minLength: 1 }),
    description: markdown('What happens here and why it matters.'),
    focus: list('Ids to highlight; everything else dims. The id syntax depends on the block type.', str('Focus target'), { default: [] }),
    payloads: list('Raw content shown with this step.', { $ref: '#/$defs/payload' }, { default: [] }),
  }),
};

const graphSet = (description) => ({
  type: 'object',
  description,
  additionalProperties: object('State change for one node or edge.', [], {
    status,
    label: str('Replacement label.'),
    sublabel: str('Replacement second line (nodes only).'),
    badge: str('Small tag on the node; an empty string removes it.'),
    hidden: bool('Hide or reveal the element.'),
  }),
});

const common = {
  id: id('Unique within the report. Used for links (#id), playthroughs and cross references.'),
  title: str('Heading above the block. Say what the reader should see.'),
  description: markdown('Caption under the title.'),
  hidden: bool('Define the block without rendering it in place, for use inside a block:playthrough stage.', false),
};
const steps = (description) => list(description, { $ref: '#/$defs/step' });

const block = (title, description, required, properties, defs = {}) => ({
  $schema: 'https://json-schema.org/draft/2020-12/schema',
  title,
  ...object(description, ['id', ...required], { ...common, ...properties }),
  $defs: { ...$defs, ...defs },
});

const graphStep = object('One playthrough step.', ['title'], {
  ...$defs.step.properties,
  set: graphSet('State changes that take effect at this step and persist in later steps, keyed by node or edge id.'),
});

export const BLOCK_SCHEMAS = {
  graph: block('block:graph', 'Nodes and edges: infrastructure, flowcharts, pipelines, dependencies, knowledge graphs. Focus targets: node, edge and group ids.', ['nodes'], {
    layout: object('Layout options.', [], {
      type: oneOf('layered: ranked flow (default). force: organic, for knowledge graphs without groups. manual: every node gives "at".', ['layered', 'force', 'manual'], { default: 'layered' }),
      direction: oneOf('Flow of a layered layout. auto picks left-to-right (LR) or top-to-bottom (TB), whichever stays more legible.', ['auto', 'LR', 'TB'], { default: 'auto' }),
    }, { default: { type: 'layered', direction: 'auto' } }),
    groups: list('Containers such as accounts, VPCs, subnets or packages. Groups can nest.', object('Container', ['id', 'label'], {
      id: id('Unique among nodes, edges and groups.'),
      label: str('Container title.', { minLength: 1 }),
      kind: oneOf('Icon next to the title.', NODE_KINDS),
      parent: id('Id of the enclosing group.'),
      direction: oneOf('Overrides the layout direction inside this group.', ['LR', 'TB']),
      columns: int('Grid columns when nothing inside the group is connected.', { minimum: 1 }),
      status,
      description: markdown('Shown in the inspector.'),
    }), { default: [] }),
    nodes: list('Nodes', object('Node', ['id', 'label'], {
      id: id('Unique among nodes, edges and groups.'),
      label: str('Name.', { minLength: 1 }),
      sublabel: str('Second line: technology, address, role.'),
      kind: oneOf('Icon and shape. "decision" is a diamond; "start" and "end" are pills.', NODE_KINDS, { default: 'service' }),
      group: id('Id of the containing group.'),
      status,
      badge: str('Small tag on the corner.'),
      rank: int('Layered layout: lowest allowed column (LR) or row (TB) inside its container, starting at 0.', { minimum: 0 }),
      at: list('Manual layout: [column, row]; fractions allowed.', num('Grid coordinate'), { minItems: 2, maxItems: 2 }),
      description: markdown('Shown in the inspector when the node is selected.'),
      payloads: list('Raw content for the inspector.', { $ref: '#/$defs/payload' }, { default: [] }),
    }), { minItems: 1 }),
    edges: list('Edges', object('Edge', ['from', 'to'], {
      id: id('Defaults to "<from>-<to>".'),
      from: id('Source node or group id.'),
      to: id('Target node or group id.'),
      label: str('Short verb phrase.'),
      style: oneOf('Line style; "dashed" reads as asynchronous or optional.', ['solid', 'dashed'], { default: 'solid' }),
      arrow: oneOf('Arrowheads.', ['forward', 'both', 'none'], { default: 'forward' }),
      status,
      description: markdown('Shown in the inspector when the edge is selected.'),
      payloads: list('Raw content for the inspector.', { $ref: '#/$defs/payload' }, { default: [] }),
    }), { default: [] }),
    steps: list('Playthrough. Focusing an edge also highlights its endpoints.', graphStep),
  }),

  sequence: block('block:sequence', 'Messages between participants over time. Without "steps", every message becomes a playthrough step. Focus targets: item and actor ids.', ['actors', 'items'], {
    actors: list('Participants, left to right.', object('Participant', ['id', 'label'], {
      id: id('Unique among actors and items.'),
      label: str('Name.', { minLength: 1 }),
      sublabel: str('Second line.'),
      kind: oneOf('Icon.', NODE_KINDS, { default: 'service' }),
      status,
    }), { minItems: 1 }),
    items: list('Messages and annotations, top to bottom.', { $ref: '#/$defs/item' }, { minItems: 1 }),
    autonumber: bool('Number the messages.', true),
    steps: steps('Custom playthrough, when one step per message is too fine-grained.'),
  }, {
    item: {
      description: 'One row of the diagram.',
      discriminator: { propertyName: 'type' },
      oneOf: [
        object('A call, event or reply.', ['type', 'id', 'from', 'to', 'label'], {
          type: { const: 'message' },
          id: id('Unique among actors and items.'),
          from: id('Sending actor.'),
          to: id('Receiving actor; equal to "from" for internal work.'),
          label: str('What is sent.', { minLength: 1 }),
          style: oneOf('sync: solid, opens an activation. async: open arrowhead. return: dashed, closes the activation.', ['sync', 'async', 'return'], { default: 'sync' }),
          status,
          time: str('Timestamp or offset shown beside the message.'),
          description: markdown('Explains the message during the playthrough.'),
          payloads: list('Raw content for the inspector.', { $ref: '#/$defs/payload' }, { default: [] }),
        }),
        object('A note across one or more lifelines.', ['type', 'over', 'text'], {
          type: { const: 'note' },
          id: id('Needed only when a step focuses the note.'),
          over: list('Actor ids covered.', id('Actor id'), { minItems: 1 }),
          text: str('Note text.', { minLength: 1 }),
          status,
        }),
        object('A state change on one lifeline.', ['type', 'actor', 'label'], {
          type: { const: 'state' },
          id: id('Needed only when a step focuses the state.'),
          actor: id('Actor whose state changes.'),
          label: str('New state.', { minLength: 1 }),
          status,
        }),
        object('A labelled line across the whole diagram.', ['type', 'label'], {
          type: { const: 'divider' },
          label: str('Phase name.', { minLength: 1 }),
        }),
        object('A framed section. Use {"type":"else"} inside "alt" to separate branches.', ['type', 'kind', 'label', 'items'], {
          type: { const: 'fragment' },
          kind: oneOf('Fragment operator.', ['loop', 'alt', 'opt', 'par', 'critical']),
          label: str('Condition or repetition.', { minLength: 1 }),
          items: list('Nested rows.', { $ref: '#/$defs/item' }, { minItems: 1 }),
        }),
        object('Starts the next branch of the enclosing fragment.', ['type', 'label'], {
          type: { const: 'else' },
          label: str('Branch condition.', { minLength: 1 }),
        }),
      ],
    },
  }),

  chart: block('block:chart', 'Bar, line, combo or pie chart over a dataset. Focus targets: "x:<value>", "x:<from>..<to>", "series:<id>", "<seriesId>@<x value>", "y:<annotation label>"; for pies "x:<label>".', ['type', 'data'], {
    type: oneOf('combo mixes bars and lines; set "type" per series.', ['bar', 'line', 'combo', 'pie']),
    data: ref('Array of row objects.'),
    x: str('Cartesian: field for the horizontal axis.'),
    xType: oneOf('category keeps row order; time and linear space points by value (line charts only).', ['category', 'time', 'linear'], { default: 'category' }),
    xLabel: str('Horizontal axis title.'),
    xFormat: format,
    series: list('Cartesian: series to draw, in fixed color order.', object('Series', ['field'], {
      id: id('Defaults to "field".'),
      field: str('Row property holding the value.', { minLength: 1 }),
      label: str('Legend name. Defaults to "field".'),
      type: oneOf('Mark, in a combo chart.', ['bar', 'line']),
      axis: oneOf('Use "right" only when units really differ.', ['left', 'right'], { default: 'left' }),
      color: int('Palette slot 1-8. Defaults to the position in the list.', { minimum: 1, maximum: 8 }),
      area: bool('Shade the area beneath a line.', false),
      opacity: num('Fill opacity of an area, band or bar.', { minimum: 0, maximum: 1 }),
      band: list('Two fields [low, high] drawn as a shaded range around a line.', str('Row property'), { minItems: 2, maxItems: 2 }),
      dashed: bool('Dashed line, for projections and targets.', false),
      stack: str('Bars sharing a stack name are stacked.'),
      format,
    }), { minItems: 1, maxItems: 8 }),
    axes: object('Value axes.', [], {
      left: { $ref: '#/$defs/axis' },
      right: { $ref: '#/$defs/axis' },
    }),
    horizontal: bool('Bar charts: horizontal bars, for long category names.', false),
    annotations: list('Reference lines. Give "x" or "y".', object('Reference line', ['label'], {
      x: { type: ['string', 'number'], description: 'Position on the horizontal axis; must be a value in the data.' },
      y: num('Position on a value axis.'),
      axis: oneOf('Axis for "y".', ['left', 'right'], { default: 'left' }),
      label: str('Text beside the line.', { minLength: 1 }),
    }), { default: [] }),
    label: str('Pie: field naming each slice.'),
    value: str('Pie: field holding each slice value.'),
    valueFormat: format,
    donut: bool('Pie: leave the centre open and show the total.', true),
    maxSlices: int('Pie: smaller slices fold into "Other".', { minimum: 2, maximum: 8, default: 6 }),
    height: int('Plot height in pixels.', { minimum: 160, maximum: 640, default: 300 }),
    steps: steps('Playthrough'),
  }, {
    axis: object('Value axis', [], {
      label: str('Axis title, including the unit.'),
      format,
      min: num('Lower bound. Bars always include zero.'),
      max: num('Upper bound.'),
    }),
  }),

  table: block('block:table', 'Data grid with sorting, search, column visibility, pagination and CSV export. Focus targets: row keys.', ['data'], {
    data: ref('Array of row objects.'),
    rowKey: str('Row property that identifies a row in "focus". Defaults to the dataset key.'),
    columns: list('Columns in order. Defaults to every property of the first rows.', object('Column', ['field'], {
      field: str('Row property; "a.b" reads nested objects.', { minLength: 1 }),
      label: str('Header. Defaults to the field name in sentence case.'),
      type: oneOf('text; code: monospace; badge: tag colored through "statuses"; bar: number with an inline bar.', ['text', 'code', 'badge', 'bar'], { default: 'text' }),
      format,
      align: oneOf('Defaults to right for numeric formats.', ['left', 'right', 'center']),
      width: int('Preferred width in pixels.', { minimum: 40, maximum: 800 }),
      wrap: bool('Wrap long text instead of truncating it.', false),
      hidden: bool('Start hidden; readers can switch it on.', false),
      statuses: { type: 'object', description: 'Maps cell values to a status for "badge".', additionalProperties: status },
      max: num('Full scale of "bar". Defaults to the column maximum.'),
    }), { minItems: 1 }),
    sort: object('Initial sort.', ['field'], {
      field: str('Column field.'),
      dir: oneOf('Direction.', ['asc', 'desc'], { default: 'asc' }),
    }),
    pageSize: int('Initial rows per page.', { minimum: 1, maximum: 500, default: 10 }),
    detail: list('Makes rows expandable. Each entry names a field whose raw value is shown.', object('Detail entry', ['field'], {
      field: str('Row property with the value, or with a data reference when "isRef" is true.', { minLength: 1 }),
      isRef: bool('The field holds a data reference such as "http#request-4".', false),
      title: str('Tab label.'),
      lang: oneOf('Syntax highlighting.', LANGUAGES),
    })),
    steps: steps('Playthrough'),
  }),

  tree: block('block:tree', 'Expandable hierarchy with optional metric columns. Give nested "nodes", or "data" plus "path" to build it from flat rows. Focus targets: node ids, or paths for data-driven trees.', [], {
    nodes: list('Nested nodes.', { $ref: '#/$defs/treeNode' }, { minItems: 1 }),
    data: ref('Array of rows, one per leaf.'),
    path: str('Row property holding a "/"-separated path.'),
    statusField: str('Row property holding a status for the leaf.'),
    descriptionField: str('Row property holding a Markdown description.'),
    metrics: list('Columns on the right.', object('Metric', ['field', 'label'], {
      field: str('Property of the row, or of a node\'s "metrics".', { minLength: 1 }),
      label: str('Header.', { minLength: 1 }),
      format,
      aggregate: oneOf('How folders summarise their descendants.', ['sum', 'avg', 'max', 'min', 'count', 'none'], { default: 'sum' }),
      bar: bool('Draw an inline bar relative to the largest sibling.', false),
    }), { default: [] }),
    expand: int('Levels expanded initially.', { minimum: 0, maximum: 20, default: 1 }),
    steps: steps('Playthrough'),
  }, {
    treeNode: object('Tree node', ['name'], {
      id: str('Focus id. Defaults to the path of names.', { minLength: 1 }),
      name: str('Name.', { minLength: 1 }),
      kind: oneOf('Icon. Defaults to folder or file.', NODE_KINDS),
      tag: str('Small tag after the name.'),
      status,
      description: markdown('Shown in the inspector.'),
      metrics: { type: 'object', description: 'Values for the metric columns.', additionalProperties: { type: 'number' } },
      payloads: list('Raw content for the inspector.', { $ref: '#/$defs/payload' }),
      children: list('Child nodes.', { $ref: '#/$defs/treeNode' }),
    }),
  }),

  timeline: block('block:timeline', 'Chronological events with exact timestamps. Without "steps", every event becomes a playthrough step. Focus targets: event ids.', [], {
    events: list('Events in order.', object('Event', ['id', 'time', 'title'], {
      id: id('Event id.'),
      time: str('ISO 8601 timestamp; UTC unless a zone is given.'),
      title: str('What happened.', { minLength: 1 }),
      description: markdown('Detail.'),
      phase: str('Consecutive events with the same phase share a heading.'),
      tag: str('Technique, system or source.'),
      status,
      payloads: list('Raw content for the inspector.', { $ref: '#/$defs/payload' }, { default: [] }),
    }), { minItems: 1 }),
    data: ref('Array of event objects with the same properties, instead of "events".'),
    steps: steps('Custom playthrough.'),
  }),

  stats: block('block:stats', 'Headline figures. Focus targets: item ids.', ['items'], {
    items: list('Figures', object('Figure', ['label', 'value'], {
      id: id('Needed only when a step focuses the figure.'),
      label: str('What is measured.', { minLength: 1 }),
      value: { type: ['string', 'number'], description: 'Literal number or text, or "=<expression>" such as "=rows | sum:bytes" to compute it from a dataset.' },
      format,
      note: str('Context: period, comparison, target.'),
      delta: str('Signed change, for example "+12%".'),
      trend: list('Sparkline values.', num('Value'), { minItems: 2 }),
      status,
    }), { minItems: 1, maxItems: 8 }),
    steps: steps('Playthrough'),
  }),

  payload: block('block:payload', 'Raw content in tabs, with highlighting, line emphasis and copy.', ['items'], {
    items: list('Payloads', { $ref: '#/$defs/payload' }, { minItems: 1 }),
  }),

  playthrough: block('block:playthrough', 'One walkthrough across several blocks. Each step highlights targets in the blocks on stage and can show payloads.', ['stage', 'steps'], {
    stage: list('Ids of the blocks to show.', id('Block id'), { minItems: 1, maxItems: 4, uniqueItems: true }),
    labels: { type: 'object', description: 'Short tab names for the stage, keyed by block id. Defaults to the block titles.', additionalProperties: str('Tab name') },
    layout: oneOf('focus: shows the blocks the current step focuses, with tabs to switch. split: shows all, stacked.', ['focus', 'split'], { default: 'focus' }),
    steps: list('Steps', object('One step across the stage.', ['title', 'focus'], {
      title: $defs.step.properties.title,
      description: $defs.step.properties.description,
      focus: {
        type: 'object',
        description: 'Maps a block id to the ids to highlight in it; the first block is the one brought to the front. An empty array shows the block without highlighting.',
        additionalProperties: list('Focus targets', str('Focus target')),
      },
      set: {
        type: 'object',
        description: 'State changes for graphs on stage, keyed by block id; they persist in later steps.',
        additionalProperties: graphSet('State changes keyed by node or edge id.'),
      },
      payloads: $defs.step.properties.payloads,
    }), { minItems: 1 }),
  }),
};

export const FRONTMATTER_SCHEMA = {
  $schema: 'https://json-schema.org/draft/2020-12/schema',
  title: 'front matter',
  ...object('Report settings between "---" lines at the top of the file.', ['title'], {
    title: str('Report title.', { minLength: 1 }),
    subtitle: str('One-sentence summary.'),
    date: str('Publication date. The builder never inserts the current date, so builds stay reproducible.'),
    author: str('Author or team.'),
    version: str('Report version.'),
    classification: str('Handling label, for example "TLP:AMBER".'),
    theme: str('Preset (slate, forest, ember, violet) or a relative path to a theme JSON file.', { default: 'slate' }),
    accent: str('Accent color override.', { pattern: '^#[0-9a-fA-F]{6}$', patternHint: 'expected a color like "#2456c4"' }),
    mode: oneOf('Initial color mode.', ['auto', 'light', 'dark'], { default: 'auto' }),
    tags: list('Short labels.', str('Tag')),
  }),
};

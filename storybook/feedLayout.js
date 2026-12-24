/* eslint-env browser */
import { feedTargetHeight } from '@/src/lib/listStyles';

const box = node => node.getBoundingClientRect();
const all = (node, selector) => Array.from(node.querySelectorAll(selector));

// The bottom of an empty inline-block sits on the text baseline.
function baseline(node) {
  const probe = document.createElement('span');
  probe.style.display = 'inline-block';
  node.append(probe);
  const y = box(probe).bottom;
  probe.remove();
  return y;
}

function inspect(surface, width, scale) {
  const target = feedTargetHeight(surface.dataset.simulation);
  function check(ok, message) {
    if (!ok)
      throw new Error(
        surface.dataset.simulation +
          ' ' +
          width +
          'px × ' +
          scale +
          ' · ' +
          message,
      );
  }
  const machines = all(surface, 'section > .machine');
  check(machines.length === 4, 'Expected four machines');
  for (const [i, machine] of machines.entries()) {
    const rect = box(machine);
    check(rect.height >= target, 'Machine strip height');
    check(
      Math.abs(
        box(machine.querySelector('b')).left -
          box(machines[0].querySelector('b')).left,
      ) <= 1,
      'Machine labels misaligned',
    );
    if (!i) continue;
    const last = all(
      machine.parentElement.previousElementSibling,
      '.machine, .sim-space, .sim-group, .sim-empty',
    ).at(-1);
    check(
      rect.top - box(last).bottom === 8,
      'Machine gap before ' + machine.textContent,
    );
  }
  for (const list of all(surface, '.sim-singles')) {
    check(
      list.previousElementSibling.matches('.machine'),
      'Singles must be first',
    );
    check(
      box(list).top - box(list.previousElementSibling).bottom === 8,
      'Gap before singles',
    );
    for (const row of all(list, '.task')) {
      check(
        getComputedStyle(row).borderTopWidth === '0px',
        'Single pane divider',
      );
      check(!row.querySelector('.sim-space, .fold'), 'Single space header');
    }
  }
  const spaces = all(surface, '.sim-space');
  for (const space of spaces) {
    const previous = space.parentElement.previousElementSibling;
    check(
      box(space).top === box(previous).bottom,
      'Space gap before ' + space.textContent,
    );
    const title = space.querySelector('.sim-space-name');
    const count = space.querySelector('.sim-count');
    for (const button of all(space, 'button'))
      check(
        getComputedStyle(button).paddingBottom === '8px',
        'Space title and controls must retain the lower inset',
      );
    check(
      Math.abs(
        box(title).left - box(spaces[0].querySelector('.sim-space-name')).left,
      ) <= 1,
      'Space labels misaligned',
    );
    check(
      Math.abs(baseline(count) - baseline(title)) <= 1 &&
        count.scrollWidth <= count.clientWidth + 1 &&
        box(count).right <= box(space).right,
      'Count clipped or misaligned',
    );
  }
  let bottom = box(surface).top - surface.scrollTop;
  for (const row of all(surface, '.machine,.sim-space,.sim-nav,.task')) {
    check(box(row).top >= bottom - 0.5, 'Overlapping adjacent rows');
    bottom = box(row).bottom;
    const actions = all(row, 'button');
    let right = box(row).left;
    for (const button of actions) {
      const rect = box(button);
      const label = button.getAttribute('aria-label');
      check(
        rect.height >= target && rect.width >= target,
        'Small target ' + label,
      );
      check(rect.left >= right - 0.5, 'Overlapping target ' + label);
      check(
        row.matches('.sim-nav') || rect.right <= box(row).right + 1,
        'Target outside row ' + label,
      );
      check(
        button.scrollWidth <= button.clientWidth + 1 &&
          button.scrollHeight <= button.clientHeight + 1,
        'Clipped action ' + label,
      );
      right = rect.right;
    }
  }
  const nav = box(surface.querySelector('.sim-nav'));
  const settings = box(surface.querySelector('[aria-label="Settings"]'));
  check(
    nav.right <= settings.left &&
      settings.width >= target &&
      settings.height >= target,
    'Settings overlaps scroll area or is undersized',
  );
  check(
    surface.scrollWidth <= surface.clientWidth + 1,
    'Horizontal overflow outside the jump list',
  );
}

// Force layout synchronously, restoring the selected preview before paint.
export function measureFeed(surface, label) {
  const { width, zoom } = surface.style;
  const priorScale = surface.dataset.scale;
  const nav = surface.querySelector('.sim-nav');
  const scroll = nav.scrollLeft;
  const measured = {};
  try {
    surface.style.zoom = '1';
    const sizes =
      surface.dataset.simulation === 'android-unfolded' ? [692] : [320, 600];
    for (const size of sizes)
      for (const scale of [1, 2]) {
        surface.style.width = size + 'px';
        surface.dataset.scale = String(scale);
        nav.scrollLeft = 0;
        inspect(surface, size, scale);
        if (label) {
          const control = all(surface, '.sim-space button').find(
            node => node.getAttribute('aria-label') === label,
          );
          measured[size + 'px × ' + scale] =
            box(control.querySelector('.sim-space-name')).top -
            box(surface).top +
            surface.scrollTop;
        }
      }
  } finally {
    surface.style.width = width;
    surface.style.zoom = zoom;
    surface.dataset.scale = priorScale;
    nav.scrollLeft = scroll;
  }
  return measured;
}

import { defaults } from './model.mjs';

export const demo = {
  ...defaults(),
  notes: [
    {
      id: 'demo-rain', date: '2026-10-12', tags: ['tag0', 'tag1'],
      body: 'I took the long way to the library after the rain. The sidewalk smelled like wet leaves. I came home with a book about clouds and a reminder to look up more often.',
    },
    {
      id: 'demo-timer', date: '2026-10-14', tags: ['tag0', 'tag2'],
      body: 'I built a little tea timer in JavaScript. When I switched tabs, the countdown drifted. I fixed it by storing the finish time and calculating what was left from the clock each time the timer updated.',
    },
    {
      id: 'demo-map', date: '2026-10-15', tags: ['tag1', 'tag3'],
      body: 'I drew a map of the neighborhood from memory. I missed two streets and remembered three places to sit. That feels like a good map for a Saturday.',
    },
  ],
  habits: [{ id: 'demo-walk', name: 'Walk after lunch', mode: 'Build', target: 10, unit: 'minutes', frequency: 3 }],
  checks: [
    { id: 'demo-check-1', habit: 'demo-walk', date: '2026-10-12', status: 'Met' },
    { id: 'demo-check-2', habit: 'demo-walk', date: '2026-10-14', status: 'Met' },
  ],
  reflections: [{
    id: 'demo-week', period: 'Weekly', date: '2026-10-12', links: ['demo-rain', 'demo-timer'],
    body: 'This week I tried to pay attention to one small thing at a time. Taking the long way to the library and fixing the tea timer both gave me a good starting point.',
  }],
};

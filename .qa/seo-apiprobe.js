const heads = { 'X-Forwarded-Proto': 'https' };
const show = (label) => (r) => r.text().then((t) => console.log(label, r.status, t.slice(0, 70)));

fetch('http://api:8000/api/posts/10105/', { headers: heads })
  .then(show('with-header:'))
  .catch((e) => console.log('with-header: FAIL', e.message));

fetch('https://api.exposing.online/api/posts/10105/')
  .then(show('public-origin:'))
  .catch((e) => console.log('public-origin: FAIL', e.message));

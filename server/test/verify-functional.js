// Phase 2 verification: good apps must pass, broken apps must fail.
// Run: node test/verify-functional.js
import { runFunctionalTests } from '../testing/functional.js'

const app = (html, js) => [
  { name: 'index.html', content: `<html><body>${html}<script src="script.js"></script></body></html>` },
  { name: 'style.css', content: '' },
  { name: 'script.js', content: js },
]

const cases = [
  ['counter good',
    app('<p id="count">0</p><button id="inc">+</button>',
      'let n=0;document.getElementById("inc").onclick=()=>{n++;document.getElementById("count").textContent=n}'),
    [{ id: 'ft-counter', requirement: 'Click increases count', pattern: 'click-state', clickSelector: '#inc', resultSelector: '#count', expectedText: '1' }],
    'passed'],
  ['counter broken',
    app('<p id="count">0</p><button id="inc">+</button>',
      'document.getElementById("inc").onclick=()=>{}'),
    [{ id: 'ft-counter', requirement: 'Click increases count', pattern: 'click-state', clickSelector: '#inc', resultSelector: '#count', expectedText: '1' }],
    'failed'],
  ['calculator good',
    app('<input id="a"><input id="b"><button id="add">Add</button><p id="result"></p>',
      'document.getElementById("add").onclick=()=>{document.getElementById("result").textContent=Number(document.getElementById("a").value)+Number(document.getElementById("b").value)}'),
    [{ id: 'ft-calc', requirement: '2+3=5', pattern: 'calculation', inputSelector: '#a', inputValue: '2', secondInputSelector: '#b', secondInputValue: '3', clickSelector: '#add', resultSelector: '#result', expectedText: '5' }],
    'passed'],
  ['calculator broken',
    app('<input id="a"><input id="b"><button id="add">Add</button><p id="result"></p>',
      'document.getElementById("add").onclick=()=>{document.getElementById("result").textContent=Number(document.getElementById("a").value)-Number(document.getElementById("b").value)}'),
    [{ id: 'ft-calc', requirement: '2+3=5', pattern: 'calculation', inputSelector: '#a', inputValue: '2', secondInputSelector: '#b', secondInputValue: '3', clickSelector: '#add', resultSelector: '#result', expectedText: '5' }],
    'failed'],
  ['todo good',
    app('<input id="task"><button id="addBtn">Add</button><ul id="list"></ul>',
      'document.getElementById("addBtn").onclick=()=>{const li=document.createElement("li");li.textContent=document.getElementById("task").value;const b=document.createElement("button");b.id="del";b.textContent="";b.onclick=()=>li.remove();li.appendChild(b);document.getElementById("list").appendChild(li)}'),
    [{ id: 'ft-todo', requirement: 'Add then remove task', pattern: 'list-add-remove', inputSelector: '#task', inputValue: 'Buy milk', clickSelector: '#addBtn', removeSelector: '#del', resultSelector: '#list li', expectedText: 'Buy milk' }],
    'passed'],
  ['todo broken',
    app('<input id="task"><button id="addBtn">Add</button><ul id="list"></ul>',
      'document.getElementById("addBtn").onclick=()=>{}'),
    [{ id: 'ft-todo', requirement: 'Add task', pattern: 'list-add-remove', inputSelector: '#task', inputValue: 'Buy milk', clickSelector: '#addBtn', removeSelector: '#del', resultSelector: '#list li', expectedText: 'Buy milk' }],
    'failed'],
  ['form good',
    app('<input id="email"><button id="submit">Submit</button><p id="msg"></p>',
      'document.getElementById("submit").onclick=()=>{document.getElementById("msg").textContent=document.getElementById("email").value.includes("@")?"Welcome":"Invalid email"}'),
    [{ id: 'ft-form', requirement: 'Bad email rejected', pattern: 'form-validation', inputSelector: '#email', inputValue: 'notanemail', clickSelector: '#submit', resultSelector: '#msg', expectedText: 'Invalid email' }],
    'passed'],
  ['form broken',
    app('<input id="email"><button id="submit">Submit</button><p id="msg"></p>',
      'document.getElementById("submit").onclick=()=>{document.getElementById("msg").textContent="Welcome"}'),
    [{ id: 'ft-form', requirement: 'Bad email rejected', pattern: 'form-validation', inputSelector: '#email', inputValue: 'notanemail', clickSelector: '#submit', resultSelector: '#msg', expectedText: 'Invalid email' }],
    'failed'],
  ['adversarial 5 vs 50',
    app('<input id="a"><input id="b"><button id="add">Add</button><p id="result"></p>',
      'document.getElementById("add").onclick=()=>{document.getElementById("result").textContent="50"}'),
    [{ id: 'ft-adv1', requirement: '2+3=5 exactly', pattern: 'calculation', inputSelector: '#a', inputValue: '2', secondInputSelector: '#b', secondInputValue: '3', clickSelector: '#add', resultSelector: '#result', expectedText: '5' }],
    'failed'],
  ['adversarial pre-existing result',
    app('<p id="count">1</p><button id="inc">+</button>',
      'document.getElementById("inc").onclick=()=>{}'),
    [{ id: 'ft-adv2', requirement: 'Click increases count to 1', pattern: 'click-state', clickSelector: '#inc', resultSelector: '#count', expectedText: '1' }],
    'failed'],
  ['adversarial cannot remove',
    app('<input id="task"><button id="addBtn">Add</button><ul id="list"></ul>',
      'document.getElementById("addBtn").onclick=()=>{const li=document.createElement("li");li.textContent=document.getElementById("task").value;const b=document.createElement("button");b.id="del";b.onclick=()=>{};li.appendChild(b);document.getElementById("list").appendChild(li)}'),
    [{ id: 'ft-adv3', requirement: 'Add then remove', pattern: 'list-add-remove', inputSelector: '#task', inputValue: 'Buy milk', clickSelector: '#addBtn', removeSelector: '#del', resultSelector: '#list li', expectedText: 'Buy milk' }],
    'failed'],
  ['adversarial missing selectors',
    app('<p id="count">0</p><button id="inc">+</button>', ''),
    [{ id: 'ft-adv4', requirement: 'Missing resultSelector must be rejected', pattern: 'click-state', clickSelector: '#inc', expectedText: '1' }],
    'unsupported'],
]

let allOk = true
for (const [name, files, tests, expected] of cases) {
  const [result] = await runFunctionalTests(files, tests)
  const ok = result.status === expected
  allOk = allOk && ok
  console.log(`${name}: got ${result.status}, expected ${expected} ${ok ? 'OK' : 'MISMATCH'} - ${result.actual}`)
}
console.log(allOk ? 'ALL OK' : 'SOME MISMATCH')
process.exit(allOk ? 0 : 1)

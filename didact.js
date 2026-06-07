function createElement(type, props, ...children) {
  return {
    type,
    props: {
      ...props,
      children: children.map(child =>
        typeof child === "object"
          ? child
          : createTextElement(child)
      ),
    },
  }
}

function createTextElement(text) {
  return {
    type: "TEXT_ELEMENT",
    props: {
      nodeValue: text,
      children: [],
    },
  }
}

// Guarda a próxima unidade de trabalho que o navegador vai processar.
// Cada unidade de trabalho é uma fiber.
let nextUnitOfWork = null

// Representa a árvore em construção.
// Ela ainda não foi aplicada no DOM.
let wipRoot = null

// Representa a última árvore que foi renderizada no DOM.
// Ela será usada para comparar o que mudou.
let currentRoot = null

// Guarda as fibers que precisam ser removidas do DOM.
let deletions = null

// O render agora não altera o DOM imediatamente.
// Ele apenas cria a raiz da nova árvore de trabalho.
function render(element, container) {
  wipRoot = {
    dom: container,
    props: {
      children: [element],
    },
    alternate: currentRoot,
  }

  // Reinicia a lista de elementos que precisam ser deletados.
  deletions = []

  // Define a raiz como a primeira unidade de trabalho.
  nextUnitOfWork = wipRoot
}

// O loop de trabalho processa pequenas partes da árvore.
// Isso evita travar a tela em árvores grandes.
function workLoop(deadline) {
  let shouldYield = false

  // Enquanto houver trabalho e ainda houver tempo livre,
  // processamos uma fiber por vez.
  while (nextUnitOfWork && !shouldYield) {
    nextUnitOfWork = performUnitOfWork(nextUnitOfWork)

    // Se o navegador estiver ficando sem tempo livre,
    // pausamos o trabalho para não bloquear a interface.
    shouldYield = deadline.timeRemaining() < 1
  }

  // Quando não há mais unidades de trabalho,
  // a árvore está pronta e pode ser enviada para o DOM.
  if (!nextUnitOfWork && wipRoot) {
    commitRoot()
  }

  // Agenda o próximo ciclo de trabalho.
  requestIdleCallback(workLoop)
}

requestIdleCallback(workLoop)

// Aplica todas as alterações calculadas durante a Render Phase.
function commitRoot() {
  // Primeiro remove os elementos que não existem mais.
  deletions.forEach(commitWork)

  // Depois aplica as mudanças a partir do primeiro filho da raiz.
  commitWork(wipRoot.child)

  // A árvore em construção passa a ser a árvore atual.
  currentRoot = wipRoot

  // Limpa a árvore de trabalho.
  wipRoot = null
}

// Aplica uma alteração específica no DOM.
function commitWork(fiber) {
  if (!fiber) {
    return
  }

  // Procura o ancestral mais próximo que tenha um nó DOM real.
  // Isso é necessário porque componentes de função não terão DOM próprio.
  let domParentFiber = fiber.parent

  while (!domParentFiber.dom) {
    domParentFiber = domParentFiber.parent
  }

  const domParent = domParentFiber.dom

  // Se a fiber é nova, adicionamos o DOM dela ao pai.
  if (fiber.effectTag === "PLACEMENT" && fiber.dom != null) {
    domParent.appendChild(fiber.dom)
  }

  // Se a fiber já existia, apenas atualizamos as props.
  else if (fiber.effectTag === "UPDATE" && fiber.dom != null) {
    updateDom(fiber.dom, fiber.alternate.props, fiber.props)
  }

  // Se a fiber foi removida da nova árvore, apagamos do DOM.
  else if (fiber.effectTag === "DELETION") {
    commitDeletion(fiber, domParent)
  }

  // Continua aplicando alterações nos filhos e irmãos.
  commitWork(fiber.child)
  commitWork(fiber.sibling)
}

// Remove uma fiber do DOM.
// Se a fiber não tiver DOM próprio, procuramos no filho.
function commitDeletion(fiber, domParent) {
  if (fiber.dom) {
    domParent.removeChild(fiber.dom)
  } else {
    commitDeletion(fiber.child, domParent)
  }
}

// Cria o nó real do DOM para uma fiber.
function createDom(fiber) {
  const dom =
    fiber.type === "TEXT_ELEMENT"
      ? document.createTextNode("")
      : document.createElement(fiber.type)

  updateDom(dom, {}, fiber.props)

  return dom
}

const isEvent = key => key.startsWith("on")
const isProperty = key => key !== "children" && !isEvent(key)
const isNew = (prev, next) => key => prev[key] !== next[key]
const isGone = (prev, next) => key => !(key in next)

// Atualiza as propriedades e eventos de um nó DOM.
// Compara as props antigas com as novas para aplicar só o necessário.
function updateDom(dom, prevProps, nextProps) {
  // 1. Remove eventos antigos que mudaram ou deixaram de existir.
  Object.keys(prevProps)
    .filter(isEvent)
    .filter(
      key => !(key in nextProps) || isNew(prevProps, nextProps)(key)
    )
    .forEach(name => {
      const eventType = name.toLowerCase().substring(2)
      dom.removeEventListener(eventType, prevProps[name])
    })

  // 2. Remove propriedades antigas que não existem mais.
  Object.keys(prevProps)
    .filter(isProperty)
    .filter(isGone(prevProps, nextProps))
    .forEach(name => {
      dom[name] = ""
    })

  // 3. Adiciona ou atualiza propriedades novas.
  Object.keys(nextProps)
    .filter(isProperty)
    .filter(isNew(prevProps, nextProps))
    .forEach(name => {
      dom[name] = nextProps[name]
    })

  // 4. Adiciona eventos novos ou alterados.
  Object.keys(nextProps)
    .filter(isEvent)
    .filter(isNew(prevProps, nextProps))
    .forEach(name => {
      const eventType = name.toLowerCase().substring(2)
      dom.addEventListener(eventType, nextProps[name])
    })
}

// Processa uma unidade de trabalho e retorna a próxima.
// A ordem é: filho, irmão, ou subir até encontrar um próximo irmão.
function performUnitOfWork(fiber) {
  const isFunctionComponent = fiber.type instanceof Function

  if (isFunctionComponent) {
    updateFunctionComponent(fiber)
  } else {
    updateHostComponent(fiber)
  }

  if (fiber.child) {
    return fiber.child
  }

  let nextFiber = fiber

  while (nextFiber) {
    if (nextFiber.sibling) {
      return nextFiber.sibling
    }

    nextFiber = nextFiber.parent
  }

  return null
}

// Atualiza uma fiber que representa um elemento HTML comum,
// como div, h1, p, button etc.
function updateHostComponent(fiber) {
  if (!fiber.dom) {
    fiber.dom = createDom(fiber)
  }

  reconcileChildren(fiber, fiber.props.children)
}

// Compara os novos elementos com as fibers antigas.
// Essa função decide se cada nó será criado, atualizado ou deletado.
function reconcileChildren(wipFiber, elements) {
  let index = 0

  // Pega o primeiro filho da árvore antiga para comparar.
  let oldFiber = wipFiber.alternate && wipFiber.alternate.child

  let prevSibling = null

  while (index < elements.length || oldFiber != null) {
    const element = elements[index]
    let newFiber = null

    // Verifica se o elemento novo e a fiber antiga são do mesmo tipo.
    const sameType =
      oldFiber &&
      element &&
      element.type == oldFiber.type

    // Caso 1: mesmo tipo.
    // Podemos reaproveitar o nó DOM antigo e apenas atualizar as props.
    if (sameType) {
      newFiber = {
        type: oldFiber.type,
        props: element.props,
        dom: oldFiber.dom,
        parent: wipFiber,
        alternate: oldFiber,
        effectTag: "UPDATE",
      }
    }

    // Caso 2: existe elemento novo, mas o tipo é diferente.
    // Precisamos criar um novo nó DOM.
    if (element && !sameType) {
      newFiber = {
        type: element.type,
        props: element.props,
        dom: null,
        parent: wipFiber,
        alternate: null,
        effectTag: "PLACEMENT",
      }
    }

    // Caso 3: existe fiber antiga, mas ela não corresponde mais ao elemento novo.
    // Marcamos essa fiber antiga para ser deletada na Commit Phase.
    if (oldFiber && !sameType) {
      oldFiber.effectTag = "DELETION"
      deletions.push(oldFiber)
    }

    // Avança para o próximo irmão da árvore antiga.
    if (oldFiber) {
      oldFiber = oldFiber.sibling
    }

    // Conecta a nova fiber como primeiro filho ou como irmã da anterior.
    if (newFiber) {
      if (index === 0) {
        wipFiber.child = newFiber
      } else {
        prevSibling.sibling = newFiber
      }

      prevSibling = newFiber
    }

    index++
  }
}

// Teste da Missão 3
const Didact = {
  createElement,
  render,
}

const container = document.getElementById("root")

function updateApp(title, description) {
  const element = Didact.createElement(
    "div",
    { style: "background: lightblue; padding: 20px; border-radius: 8px;" },
    Didact.createElement("h1", null, title),
    Didact.createElement("p", null, description)
  )

  Didact.render(element, container)
}

// Teste inicial: cria os elementos no DOM.
updateApp(
  "Mission 3: Fiber Tree works! 🌳",
  "Wait 2 seconds for the update..."
)

// Teste de atualização: reaproveita os nós e muda apenas o necessário.
setTimeout(() => {
  updateApp(
    "Mission 3: Reconciliation works! 🔄",
    "The DOM was updated without recreating the wrapper div."
  )
}, 2000)
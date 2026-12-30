// Relógio num worker: o Chrome abranda os temporizadores dos separadores escondidos, mas não este.
setInterval(() => postMessage(1), 4000);

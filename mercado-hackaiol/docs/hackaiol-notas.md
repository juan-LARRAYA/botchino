# HackaIOL | Notas e ideas

## 1. Reto oficial

1.1. Construir una solución que use IA sobre el MCP de IOL. El conector da acceso autorizado a datos de cuenta y de mercado desde asistentes compatibles. El evento se realizará el 12 de diciembre de 2026, de 11:00 a 19:00, en equipos de tres. [Convocatoria oficial](https://csitba-hackaiol.web.app) · [Documentación del MCP](https://mcp.invertironline.com/documentacion-tecnica)

1.2. La convocatoria propone como punto de partida el resumen de cartera, el análisis de opciones, la simulación de renta fija y las sugerencias de salida automática. IOL ya publica ejemplos de resumen de movimientos y análisis de opciones, y el MCP incluye simuladores de renta fija. [Ideas de la convocatoria](https://csitba-hackaiol.web.app/#ideas) · [Ejemplos de IOL](https://mcp.invertironline.com/) · [Documentación del MCP](https://mcp.invertironline.com/documentacion-tecnica)

## 2. Objetivos de IOL y posible motivo de la hackathon

2.1. **Metas públicas para 2031.** IOL aspira a pasar de 589.000 a 1,5 millones de clientes activos y de USD 3.500 millones a USD 10.000 millones en activos bajo custodia. La estrategia incluye mejorar la inversión autogestionada, captar clientes por canales digitales y fortalecer las relaciones existentes. IOL presenta el MCP y la incorporación guiada de nuevos inversores como parte de su oferta. [Oferta de IOL](https://filemanager-cdn.mziq.com/published/f268bc0f-c34f-4801-ae12-725173efc367/cc08c177-1aa6-4972-9b2e-6ae0592f15db#page=35) · [Estrategia](https://filemanager-cdn.mziq.com/published/f268bc0f-c34f-4801-ae12-725173efc367/cc08c177-1aa6-4972-9b2e-6ae0592f15db#page=39) · [Metas para 2031](https://filemanager-cdn.mziq.com/published/f268bc0f-c34f-4801-ae12-725173efc367/cc08c177-1aa6-4972-9b2e-6ae0592f15db#page=41)

2.2. **Motivos posibles del evento.** Probar qué usos del MCP resultan valiosos, detectar datos o herramientas que los equipos echan de menos y conocer talento técnico. La convocatoria sí menciona que IOL contrata a jóvenes del sector tecnológico y apoya a Computer Society ITBA. Los dos primeros motivos son hipótesis derivadas del formato del reto. [Organizadores](https://csitba-hackaiol.web.app/#organizan)

## 3. Problemas de usuarios por investigar

3.1. **Saldo disponible y dinero pendiente.** Una persona puede ver fondos en su cuenta y tener dudas sobre cuánto podrá retirar o cuándo. El MCP informa saldos por moneda y plazo. La disponibilidad en IOL y la acreditación en el banco tienen plazos propios. [Ayuda sobre saldos](https://iol.invertironline.com/User/Articulo?articleId=4417742448795) · [Ayuda sobre retiros](https://iol.invertironline.com/User/Articulo?articleId=4405692884507) · [Documentación del MCP](https://mcp.invertironline.com/documentacion-tecnica)

3.2. **Cambio de patrimonio y rendimiento.** Si subió el valor de la cuenta, el usuario puede querer saber cuánto corresponde a aportes, retiros o al rendimiento de las inversiones. La viabilidad del cálculo depende de que estén disponibles el historial de movimientos y las valoraciones necesarias. [Documentación del MCP](https://mcp.invertironline.com/documentacion-tecnica)

3.3. **Órdenes parciales.** Si alguien solicita 100 títulos y recibe 50, puede necesitar saber qué parte se ejecutó, cuál sigue pendiente y qué cambios se pueden verificar. El MCP expone el estado de una orden puntual. [Ayuda sobre órdenes parciales](https://iol.invertironline.com/User/Articulo?articleId=4405703375131) · [Documentación del MCP](https://mcp.invertironline.com/documentacion-tecnica)

3.4. **Validación con mentores.** ¿Cuál de estas consultas llega con más frecuencia a soporte? ¿Qué caso puede reconstruirse con los datos que entrega el MCP? El centro de ayuda documenta estas situaciones, pero su frecuencia e impacto requieren evidencia adicional.

## 4. Prototipo propuesto en la conversación

4.1. **Pregunta de ejemplo.** «Necesito $200.000 para el próximo día hábil. ¿Cuánto tendré disponible para retirar?».

4.2. **Demostración en modo de solo lectura.** El usuario indica monto, moneda y fecha. El programa toma el saldo disponible y los importes pendientes, aplica las reglas de liquidación y calcula cuánto faltaría. La IA interpreta la pregunta y explica el cálculo. Cuando los datos solo permiten estimar una fecha, la interfaz la presenta como estimada. [Documentación del MCP](https://mcp.invertironline.com/documentacion-tecnica)

## 5. Ideas del equipo

### 5.1. Entrenar una IA sin exponer los datos privados de las personas

**Idea.** ¿Es posible que un modelo aprenda de la información de varias personas sin que quien coordina el entrenamiento tenga que recibir o ver los datos originales?

**Sí.** Con **aprendizaje federado**, cada dispositivo o institución ejecuta una parte del entrenamiento con sus datos locales. El servidor combina los cambios que aportan los participantes para mejorar un modelo común. Los registros originales permanecen en cada origen. [Trabajo original sobre aprendizaje federado](https://proceedings.mlr.press/v54/mcmahan17a.html)

Las actualizaciones individuales también pueden revelar información. La **agregación segura** permite que el coordinador vea el resultado conjunto y protege cada actualización individual bajo los supuestos del protocolo. La **privacidad diferencial a nivel de usuario** limita matemáticamente cuánto puede revelar el resultado sobre la contribución de una persona. Una protección más fuerte puede reducir la precisión. [Agregación segura en aprendizaje federado](https://www.nist.gov/blogs/cybersecurity-insights/protecting-model-updates-privacy-preserving-federated-learning) · [Guía de privacidad diferencial del NIST](https://www.nist.gov/publications/guidelines-evaluating-differential-privacy-guarantees)

**Caso en producción.** Google usó aprendizaje federado y privacidad diferencial para entrenar un modelo que predice la siguiente palabra en el teclado Gboard en español. [Experiencia de Gboard](https://research.google/blog/federated-learning-with-formal-differential-privacy-guarantees/)

**Otra técnica relacionada.** El cifrado homomórfico permite que un servidor ejecute cálculos sobre datos que recibe cifrados. Es una opción para el escenario en que el servidor debe procesar información sin acceder a su contenido en claro. [Cifrado homomórfico según el NIST](https://csrc.nist.gov/projects/pec/fhe)

**Posible aplicación a HackaIOL.** Explorar un clasificador que reconozca si una consulta trata de un retiro, saldo pendiente u orden parcial. Una demostración podría entrenar el clasificador en varios clientes simulados con ejemplos ficticios y usar el MCP en modo de solo lectura para resolver el caso de una cuenta autorizada. La protección del entrenamiento y los datos que recibe el asistente durante la consulta requieren diseños propios. Para validar el valor de la idea, queda por saber si IOL tiene una necesidad real de aprender de datos que deben permanecer en distintos dispositivos o instituciones.

### 5.2. Consultar una cartera sin exponerla al proveedor de IA

**Idea del equipo.** Desde una cuenta que podría tener USD 20.000 y varias posiciones, preguntar «¿Qué compré hoy?», «¿Cuánto rindió mi cartera hoy?», «¿Qué acciones tuvieron un comportamiento similar?» o «¿Qué otros productos ofrece IOL?». El usuario debería poder obtener una respuesta sin entregar su cartera, su historial de operaciones o el saldo a un proveedor externo.

**Qué ofrece IOL.** Su MCP ya permite que una aplicación autorizada consulte posiciones, saldos, operaciones ejecutadas y precios históricos. La opción de solo lectura impide ejecutar operaciones. IOL dice que su servidor MCP no almacena el contenido de las conversaciones. La documentación pública describe el acceso del cliente al MCP y deja abierta la cuestión de cómo cada proveedor de IA procesa los datos que recibe. [Documentación técnica de IOL](https://mcp.invertironline.com/documentacion-tecnica)

**Por qué muchos asistentes tienen un alcance limitado.** Responder una pregunta general requiere documentación pública. Responder por una cuenta requiere autenticar al titular, limitar qué registros puede consultar el asistente, verificar el resultado y definir dónde pasan o se guardan la consulta y la respuesta. Una derivación humana también puede resolver casos que requieren revisión o acceso adicional. En Argentina, la Ley 25.326 exige tratar datos pertinentes para la finalidad, protegerlos y guardar confidencialidad. Si se transfieren datos personales al exterior, hay que evaluar las reglas aplicables a ese flujo. [Ley 25.326, arts. 4, 9, 10 y 12](https://www.argentina.gob.ar/normativa/nacional/ley-25326-64790/actualizacion) · [Guía de transferencias internacionales de la AAIP](https://www.argentina.gob.ar/transferencias-internacionales)

**Qué protege cada control.** HTTPS protege la comunicación durante el traslado. El modo de solo lectura limita qué puede hacer el conector. La disociación exige que los datos ya no se puedan asociar con una persona identificable. Quitar el nombre reduce la exposición, pero una combinación singular de importes, instrumentos y horarios aún podría identificar a alguien. [Ley 25.326, art. 2](https://www.argentina.gob.ar/normativa/nacional/ley-25326-64790/actualizacion) · [Documentación técnica de IOL](https://mcp.invertironline.com/documentacion-tecnica)

**Opciones técnicas.**

- **Procesamiento local o dentro del entorno de IOL.** Un modelo local interpreta la intención de la consulta y un componente autorizado obtiene los datos y calcula el resultado. La aplicación presenta el resultado al titular. Si se usa un modelo externo para redactar, solo recibe una plantilla o campos autorizados. Para mantener oculta también la pregunta, el texto original se interpreta localmente.
- **Cifrado homomórfico.** Una implementación compatible permite que el servidor calcule sobre la solicitud y los datos cifrados, y devuelva un resultado cifrado sin tener la clave privada. El titular o su aplicación descifra la respuesta. Se han demostrado modelos de lenguaje que operan así, aunque ejecutar el modelo completo tiene un costo considerable. El MCP es el protocolo de acceso a las herramientas. El cifrado durante el cálculo requiere otra capa. [NIST sobre cifrado homomórfico](https://csrc.nist.gov/projects/pec/fhe) · [EncryptedLLM, ICML 2025](https://proceedings.mlr.press/v267/de-castro25a.html) · [Análisis de latencia en IACR](https://opencryptology.org/2026/935)
- **Entorno de ejecución confiable o enclave.** El cliente coteja una prueba criptográfica del entorno antes de enviarle los datos. El programa los descifra y usa dentro del entorno aislado. OpenAI presenta *Private Inference* como una vista previa de API para flujos elegibles. [NIST sobre computación confidencial](https://csrc.nist.gov/glossary/term/confidential_computing) · [OpenAI Private Intelligence](https://openai.com/business/private-intelligence/)
- **Aprendizaje federado.** Protege el proceso de aprendizaje distribuido. Consultar la cartera de una persona después del entrenamiento requiere controlar por separado qué información recibe cada sistema. [Aprendizaje federado](https://proceedings.mlr.press/v54/mcmahan17a.html)

**Prototipo para el evento.** Interpretar localmente «¿Qué compré hoy?» y obtener los movimientos mediante el MCP en modo de solo lectura. Como segunda consulta, calcular el rendimiento diario si hay valoraciones del período y datos suficientes sobre los movimientos. Mostrar los resultados dentro de la aplicación. Si existe una llamada al modelo externo, usar solo una plantilla con marcadores y completar los valores en el cliente. Para la demostración, comprobar con una cuenta ficticia que el saldo de USD 20.000, los símbolos privados, las cantidades y el texto original están ausentes de la solicitud externa. Confirmar con los mentores el acceso para clientes propios o un entorno de prueba del MCP. [Herramientas de solo lectura de IOL](https://mcp.invertironline.com/documentacion-tecnica)

**Extensiones posibles.** Comparar el comportamiento histórico de instrumentos de la cartera contra series de mercado de un período explícito. Para explicar qué productos ofrece IOL, basta el catálogo público. Las consultas personalizadas de banca y otros servicios con datos reservados pueden usar la misma arquitectura de acceso limitado y cálculo privado. [Cobertura de IOL](https://www.gruposupervielle.com/es/acerca-de-nosotros/nuestros-negocios/) · [Datos históricos de mercado en el MCP](https://mcp.invertironline.com/documentacion-tecnica)

## 6. Titularidad del prototipo de HackaIOL

6.1. **Regla general en Argentina.** La Ley 11.723 protege el código fuente y objeto, así como otras expresiones originales. Las ideas y métodos abstractos quedan fuera de la protección por derecho de autor. En principio, los autores tienen la titularidad inicial, con excepciones como ciertos programas creados por empleados en sus funciones. Si varios integrantes son coautores de una obra indivisible, la ley prevé derechos iguales salvo acuerdo especial. La cesión de derechos y la licencia de uso son figuras distintas. [Ley 11.723, arts. 1, 4, 16, 17, 51 y 55 bis](https://www.argentina.gob.ar/normativa/nacional/ley-11723-42755/actualizacion)

6.2. **Situación del evento.** La convocatoria pública, el primer paso visible del formulario y el anuncio del organizador no muestran una cláusula sobre los derechos de los proyectos. La titularidad y el permiso para reutilizar el prototipo pueden depender de las bases completas, los términos que acepte el equipo y el acuerdo entre sus integrantes. [Convocatoria](https://csitba-hackaiol.web.app) · [Inscripción](https://csitba-hackaiol.web.app/signup) · [Anuncio de Computer Society ITBA](https://www.csitba.com.ar/news/hackaiol-una-hackathon-para-construir-con-ia-sobre-el-mcp-de-iol)

6.3. **Pregunta para el organizador.** «¿Pueden compartir las bases completas de HackaIOL? ¿El equipo conserva los derechos sobre el código previo y el prototipo? ¿Qué licencia o cesión se exige a favor de IOL o del organizador? ¿Cambia si el equipo gana un premio? ¿Podemos publicar, reutilizar y comercializar el proyecto después del evento?».

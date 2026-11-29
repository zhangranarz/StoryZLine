# StoryZLine

A small local web tool for tracing an eComm API through its code. Type the **API** path and give it the locations in Bitbucket of the **Route** configuration file, the **Endpoint** and, in the **APIController** box, the **API** interface and the **Controller** next to it, and the **Command**. It pulls them and follows the API: the route entries for that path, the Endpoint method(s) mapped to it, the API method(s) they call, the Controller method(s) that implement them, and the Command method(s) those call.

## Setup

1. Windows: nothing to install (see *Running on another computer*). Elsewhere: Node.js 18 or newer, with no `npm install` needed.
2. Double-click `start.cmd` (or run `npm start`) and open http://127.0.0.1:5180.
3. Open the **⚙ Settings** tab and, under **Bitbucket**, enter:
   - **Bitbucket URL**: the address you open Bitbucket at (with any context path, e.g. `https://git.bank.com/bitbucket`), or `https://bitbucket.org` for Cloud.
   - **User ID** and **Password**. If your Bitbucket uses SSO or two-factor login, use an HTTP access token as the password. Bitbucket Cloud needs an API token, not your account password.

   Click **Log in** to check it; it takes you back to the **eComm** tab, where you pull files. The password is sent only to this local server and on to Bitbucket, and is never saved. The other fields are remembered in your browser.

With the Node.js server you can also preset the URL and defaults in a `.env` file (see `.env.example`). `.env` is git-ignored.

If your company uses its own TLS certificate authority, start Node with `NODE_EXTRA_CA_CERTS=path\to\corp-ca.pem`.

## Try it without Bitbucket

`samples/` holds a demo Endpoint, API interface and Controller (plus a JAX-RS example) and `tools/mock_bitbucket.py`, a pretend Bitbucket that serves them (Python only). See [samples/README.md](samples/README.md) for the steps.

## Running on another computer

StoryZLine has three interchangeable servers, all with the same page, behaviour and security rules. `start.cmd` uses the first one the laptop can run:

| Server | Needs |
|---|---|
| `server.js` | Node.js 18+ |
| `server.py` | Python 3.7+ (standard library only, no `pip install`) |
| `server.ps1` | Windows PowerShell 5.1, built into Windows 10/11 |

1. Get the code: `git clone https://github.com/zhangranarz/StoryZLine.git`, or **Code > Download ZIP** on GitHub and unzip it. (Don't run `start.cmd` from inside the ZIP.)
2. Double-click `start.cmd`. It opens http://127.0.0.1:5180 **on that same computer**.

To start one by hand: `node server.js`, `python server.py --open` (or `py -3 server.py --open`), or `powershell -NoProfile -ExecutionPolicy Bypass -File server.ps1 -Open`.

If it doesn't work:
- *Blocked by group policy* / *"running scripts is disabled on this system"*: your company blocks that runtime. `start.cmd` tries the others first, so this means none of Node.js, Python or PowerShell scripts is allowed. Ask IT to approve one of them.
- *"Python was not found; run without arguments to install from the Microsoft Store"*: that is a Windows shortcut, not Python. Python isn't installed.
- *Window flashes and closes*: open a Command Prompt in the folder and run `start.cmd` there to see the message.
- *`EADDRINUSE`*: something already uses port 5180. Run `set PORT=5181` then `start.cmd`, and open http://127.0.0.1:5181.
- *"Tunnel connection failed: 407 Proxy Authentication Required"* (Python server): the company web proxy wants a Windows sign-in Python can't do. The Python server now connects directly when that happens (`--proxy auto`, the default), which works for an internal Bitbucket on the VPN. If it still fails: `python server.py --open --proxy direct`, or, if Bitbucket is only reachable through the proxy, `--proxy http://user:password@proxy-host:port`.
- *"Could not reach Bitbucket"*: that laptop can't reach the Bitbucket server. Connect to the company network/VPN and check the URL opens in its browser.
- *`UNABLE_TO_GET_ISSUER_CERT_LOCALLY`* or *`SELF_SIGNED_CERT_IN_CHAIN`*: your company's certificate authority. Run `set NODE_EXTRA_CA_CERTS=C:\path\to\corp-ca.pem` before `start.cmd`.
- The server only accepts connections from the computer it runs on. Opening `127.0.0.1:5180` on one laptop never reaches the server on another; run it on each laptop.

## Pick from Excel

Instead of typing Bitbucket details, keep them in an Excel sheet. The first sheet needs a header row with these columns (any order; a title row above it is fine; other columns such as Branch are ignored):

| Bitbucket URL | Project key | Repository |
|---|---|---|
| https://bitbucket.yourcompany.com | ECOM | ecomm-api |
| | | ecomm-batch |
| | PAY | pay-api |

One row per repository. An empty **Bitbucket URL** or **Project key** cell means "same as the row above", so you only need to write them once (merged cells work too). **Download** in Settings gives you a template CSV to start from.

1. In the **⚙ Settings** tab, click **Load** and choose the `.xlsx` (or `.csv`) file. It is read in your browser only, and remembered there until you click **Forget**. The **Bitbucket URL** is filled in from it (a dropdown if the sheet has several; **Other URL…** to type one).
2. In the **eComm** tab, type the **API** path and fill in the **Endpoint**, **Route**, **APIController** and **Command** boxes. They sit in one **Files** section that you can **Hide** (and **Expand** again) from its heading, remembered in the browser; hidden, the heading lists the files filled in, and Pull opens it again if a file is missing. All have URL, Project and Repository. The Endpoint and Command boxes have one Path and one **File** + Extension; the APIController box has one Path and a row each for **API File** and **Controller File** (with their Extension), in the same folder; the Route box has a row each for **Endpoint File** and **Reference File**, each with its own **Path**, File and Extension (`.xml` by default):

   | Part | Input |
   |---|---|
   | URL | the Bitbucket URL, filled in from Settings |
   | Project, Repository | dropdowns from the sheet, Repository narrowed by Project; **Other…** to type a value (plain text boxes without a sheet) |
   | Path | text |
   | File / API File / Controller File | the file name, text |
   | Extension | dropdown: `.java` (default; `.xml` for Route), `.xml`, `.properties`, `.yml`, `.yaml`, `.json`, `.sql`, `.wsdl`, `.xsd`, `.kt`, `.groovy`, `.gradle`, `.jsp`, `.txt`, *(no extension)*, or **Other…** to type one; added unless File already ends with it |

3. Each file's joined Bitbucket URL updates as you change the parts: under the line of the one-file boxes, and at the end of each file's row (API File, Controller File) in the APIController box. You can edit it before pulling:
   `URL /projects/ Project /repos/ Repository /browse/ Path / File Extension`

   The **Command** box can stay empty when the Controller method carries `@CommandHandler(command = "…")`: the Command file is then found and pulled by itself, and the box is filled in with it (see below).

   No branch is added, so Bitbucket uses the repository's default branch. To pull another branch, add `?at=<branch>` to the end yourself. A file with no name is skipped.
4. Click **Pull from Bitbucket** (or press Enter).

Old `.xls` files aren't supported. In Excel, use *File > Save As > Excel Workbook (.xlsx)* or CSV.

## Repository tab

To see how a repository is laid out: in the **Repository** tab pick the Project and Repository (from the Excel list, like the eComm boxes; the URL comes from Settings), optionally a **Path** to scan only one folder, and click **Pull from Bitbucket**. Every file under it is listed through Bitbucket's REST API (`/rest/api/1.0/projects/…/repos/…/files`, all pages; on Bitbucket Cloud the `src` listing of the default branch) and shown as a folder tree: each folder with how many files it holds, starting hidden (click to **Expand**, or **Expand all** / **Hide all**), each file a link to it in Bitbucket. **Filter file names** shows only the files whose name or path contains the text, with their folders opened. At most 50,000 files are listed; for a bigger repository, scan one folder at a time with Path.

The results are in four sub-tabs under the button: **Folders** (the tree above), **Endpoints**, **Routes** and **Components**, each with its count (`…` while it is still reading). One shows at a time; click one, or use the arrow keys. The last one chosen is remembered in the browser and stays chosen when you pull again.

Below the tree, **Endpoints** lists the Path to Endpoint mappings of every `.java` file under a folder named `endpoint` (at any level; change the name in **Java files under folder** and click **Map endpoints**, remembered in the browser). Each file is pulled (six at a time, at most 300) and read like the Endpoint box (Spring `@RequestMapping`/`@GetMapping`/…, JAX-RS `@Path`/`@GET`/…, class and method paths joined): one row per mapping with HTTP, Path, `Class.method()` and the file, linked to that line in Bitbucket. Files without a mapping, and files that could not be read, are counted in a note. **Trace** fills in the eComm tab's Endpoint box and API with that row; **Copy** copies the list tab-separated, to paste into Excel.

Next to it, **Routes** lists the Route Id to From URI mappings of every `.xml` file under a folder named `routes` or `resources` (at any level, so `resources/routes/base/…` and files directly in `resources` too; each file once). Change the names in **XML files under folders**, separated by commas, and click **Map routes** (remembered in the browser). XML files with no route (e.g. `logback.xml`) are only counted in the note. The Endpoints folder box takes several names separated by commas too. Each file is pulled and read like the Route flow: one row per `<route>` with its `id`, its `<from uri>` and the file, linked to that line in Bitbucket. A From URI used by more than one route is marked *duplicate* (Camel would start only one of them); files without a `<route>`, and files that could not be read, are counted in a note. **Copy** copies the list tab-separated.

**Components** has two sub-sub-tabs, **Processor** and **Bean** (opens by default; the choice is remembered). **Processor** lists every `.java` file under a folder named `processor`, at any depth (its subfolders too; change the name in **Java files under folder**, several separated by commas, and click **Map processors**), in the same columns as **Bean**: **Component** (like Bean Id: the Spring `@Component("name")` value; for a bare `@Component`, Spring's default name, the class name with a lower-case first letter, marked *(default)*; — without one), **Class** (package and class name, tagged *Processor* when it implements Camel's `Processor`), **File path** (the folder the file is in) and **Java file** (the file name, linked to the class line); unlike Bean there is no Defined in column, as a component is declared in its own Java file. Sorted by Component, files without one last. A component name on two classes is marked *duplicate*. **Copy** copies the list tab-separated. **Bean** lists the Spring beans in the same XML files, so under `routes` and `resources` by default (read in the same run, nothing pulled twice; the card says which folders): each `<beans:bean id="…" class="…">` (or `<bean>`) with its **Bean Id**, its **Class**, its **Java file** and where it is defined. The Java file is worked out as for the Processor pane (the XML's module: before `src/main`, then `src/main/java` and the package) and looked up in the scanned file list: a link when it is there; if it is not, the class is looked up in the **Processor** list (same package and class, else the only class of that name, marked *by name*) and that Java file is linked, tagged *from Processor*; otherwise *not in the repository* (a library class, or another module), *outside the scanned folder* when Path limited the scan. A bean id defined more than once is marked *duplicate*. **Copy** copies the list tab-separated.

The Endpoints list is also saved in the browser as that repository's **Endpoint index** (per Bitbucket URL; the newest list replaces the older one, so rescan when the code changes). In the eComm tab, **Find Endpoint** next to the API searches every index of the current Bitbucket URL with the same rules as the Endpoint box (exact match first, then the longest end-of-path match; context path, `{var}` segments and a query string allowed for). One Endpoint file found: the Endpoint box is filled in. Several files: a list to pick from (**Use**). None, or no index yet: it says so, with a link to the Repository tab. The message collapses to one heading line with the gist of each part (e.g. *Found /payments/submit (POST) · Route: 4 Endpoint Files … · Reference: 3 Reference Files filled in*): click it to **Expand** the details, again to **Hide** them. It starts hidden and then stays as you last left it; problems and lists to pick from always open. **Pull from Bitbucket** with an API but an empty Endpoint File does the search first, and goes on only when it finds one file.

The Routes list is saved the same way, as the **Routes index**. When Find Endpoint finds the Endpoint method (e.g. `processSubmitApi`), it also looks for the routes whose From URI has `_processSubmitApi` as a whole name (the Route matching rule) and fills the **Route** box: its Project and Repository, and one **Endpoint File** row per file that has such a route (rows are added or removed to fit; **+ Endpoint File** and **×** work as for Reference File; the Reference Files are left as they are). Routes in the Endpoint's own repository come first; routes in other repositories are counted in the message. Pull with an API and an Endpoint File but an empty Route Endpoint File fills the Route box the same way first; during Pull, Endpoint Files you filled in yourself are never replaced.

The Routes index also records which other routes each route calls (`<to uri="direct:…"/>`, `seda:`, `vm:`, `direct-vm:`, also in `wireTap`, `enrich`, … and inside `choice`/`doTry`). After filling the Endpoint Files, Find Endpoint follows those calls from the found routes through the Routes index of that repository (by `<from uri>`, else by route id, as the Route flow does), and on from every route it reaches. Each route file reached that is not already an Endpoint File becomes a **Reference File** row (rows added or removed to fit; cleared when the routes call no other file). Calls with no route in the index are named in the message. The Beans list is saved too (**Beans index**), and the Routes index records the beans each route uses (`bean:x`, also `url=`, `<bean ref>`, `<process ref>`): for every route reached, the XML file that defines each of its beans (e.g. a Spring beans file under `resources` with no routes) becomes a Reference File as well, so the Processor links and the Reference list work for those beans. A bean with no XML definition (e.g. an annotated `@Component`) is skipped. An index saved before this was added has no calls or beans: click **Map routes** again.

**Pull from Bitbucket** does the same with the files it has just pulled, however the Route box was filled in (by hand, with a pattern, or by Find Endpoint): it reads the routes of the API's Endpoint method(s) (`…_method`) in the pulled Endpoint Files, follows their `direct:`/`seda:`/`vm:` calls through the pulled files and the Routes index, and **adds** each route file reached that is not pulled yet as a Reference File (your Reference Files stay) and pulls it in the same run, so it is in the Route flow and the Route pane at once. Calls it cannot find are named, with a hint to scan the repository (Routes) in the Repository tab.

## What you can enter

Each box's file URL (built from its parts, or typed/pasted) can be any of:
- A Bitbucket Server URL copied from the browser: `https://git.bank.com/projects/ECOM/repos/ecomm-api/browse/src/main/java/.../PortfolioEndpoint.java?at=refs/heads/develop`
- A Bitbucket Cloud URL: `https://bitbucket.org/<workspace>/<repo>/src/<branch>/<path>`
- A plain path inside that box's Project and Repository: `src/main/java/.../PortfolioEndpoint.java`

## How the API path, Endpoint, Route, API, Controller and Command are matched

- **Endpoint → Route**: once the Endpoint method is found (e.g. `processSubmitApi()`), the route file is searched for `_processSubmitApi` as a whole name, normally in a Camel `<from uri="direct:xx.xx_processSubmitApi"/>`. The `<route id="…">` element around it is that method's route: its id is shown in the Flow table's Route column and in the diagram, and the Route pane shows only that `<route>…</route>` section for the selected row. XML comments are ignored.
- **Several Route files**: put `*` in the **Endpoint File**, e.g. `payment*` (Extension `.xml`). On **Pull from Bitbucket** the folder in Path is listed through Bitbucket's REST API (all pages; Bitbucket Server and Cloud), and every file whose name fits is pulled: `payment.xml`, `payment-v-1.1.xml`, `payment-spl-1.1.xml`, … (`*` stands for any characters; case is not minded; at most 50 files). The route search runs in each of them. The Flow table lists every route found with its file name under it, the diagram has a box per route, and the Route pane has a tab per file, showing how many routes the selected row has in each (`0` greyed out). **Hide files without a route** (on by default, remembered in the browser) leaves out the tabs of files where the selected row has no route; untick it to see them all. A file that could not be pulled keeps its tab, and if no file has a route, all are shown. The first file with a route for the row opens; clicking a route box in the diagram opens its file's tab. The login needs read access to the folder listing as well as to the files.
- **Route flow** (**Route › Flow**): the selected row's route(s) step by step (one tab per route when the row has several, e.g. the same method routed from four files), in file order: `from`, `log`, `setHeader`/`setProperty` (with the value), `process`, `bean`, `to`, `wireTap`, `marshal`, … and blocks such as `choice` / `when` (with its condition) / `otherwise`, `doTry` / `doCatch` (with the exception), `split`, `filter`, nested under them. A call to another route (`direct:`, `direct-vm:`, `seda:`, `vm:`) is followed into the `<route>` whose `<from uri>` is that endpoint, in any pulled Route file, and shown nested under the call (a call back into a route already on the way is marked, not repeated). A call with no such route in the pulled files says so; widen the Endpoint File pattern (e.g. `*`) to pull more. A `bean:name?method=m` or `<bean method="m">` step links to the Controller (or API) method `m()` when there is one. Each step's file and line is a link to it in the Route pane. Followed routes (including those from Reference Files) start hidden, showing only their heading and how many steps they have: click a heading to **Expand** it (and again to **Hide** it), or use **Expand all** / **Hide all** at the top of the card. Expanded routes stay open on other rows and after pulling again, until the page is reloaded.
- **Beans and Processors**: a step that uses a bean (`<to uri="bean:validateSubmitProcessor"/>` (or `url=`), `<bean ref="x" method="m"/>`, `<process ref="x"/>`, `class:a.b.C`, `ref:x`) is looked up in the Spring bean definitions of every pulled Route and Reference File: `<beans:bean id="validateSubmitProcessor" class="com.base.procssor.ValidateSubmitProcessor">` (also `<bean>`, and the names in `name="…"`). The class's Java file is worked out from the XML file that defines the bean, in the same Project and Repository: its folders before `src/main`, then `src/main/java` and the package. For example `…/browse/spl-src/src/main/resources/AA.xml` gives `…/browse/spl-src/src/main/java/com/base/procssor/ValidateSubmitProcessor.java`. It is pulled and shown in the **Processor** pane (a tab per class the selected row uses), at the class line and the method the route calls (`process()` for a Processor, or `method=`). The step gets a **→ class ValidateSubmitProcessor** link to it, and the **Reference** list has a line for the bean: ✓ with its class and Java file, or ✗ when no `<bean>` has that id or the Java file is not there. A bean whose class file was already pulled (e.g. the Controller) links to that pane instead. When no pulled XML file has a `<bean id>` for the name, it is looked up as a Spring **@Component** in the **Components index** (the Repository tab's Components › Processor list, saved in the browser; the Route file's repository first): its class and Java file are used the same way, and the Reference list tags it *@Component*. Scan the repository in the Repository tab once to make the index.
- **Reference File** (second file row of the Route box, with its own **Path**, as base routes often sit in another folder; `.xml`, `*` allowed; **+ Reference File** adds another row, e.g. for base routes in a third folder, and **×** removes it; the rows are remembered in the browser): the base routes file(s) that the routes call. They are not searched for the Endpoint method; they are pulled into extra tabs of the Route pane (marked **ref**, never hidden) and used to follow and check route references. A reference (`direct:x`, `seda:x`, …) is matched to the route whose `<from uri>` has the name `x` in any Route or Reference Route file, else to the route whose **id** is `x` (tagged *by route id*). Under the Route flow, the **Reference** list has every reference once (it starts hidden, with the count in its heading, e.g. *9 of 9 found*: click it to **Expand**, again to **Hide**; **Expand all** / **Hide all** include it): ✓ with the route it leads to (tagged *Reference Route* when it is in a Reference Route file), or ✗ *not found*; the card header counts them (e.g. `5 of 5 references found`).
- **Fallback, API path → Route**: if no route matches by method name, the route file is searched as text (XML, properties, YAML, …). Lines holding a path pattern that matches the API path are shown: `{var}` and `*` match one segment, `**` any number, and a context path like `/spl-banking` may be on either side. If none match, lines containing at least three consecutive segments of the API path; with no API path, lines naming the Endpoint class. The Route pane then shows those lines with two lines of context, the same for every row.
- **API path → Endpoint**: the API path or full URL, e.g. `/spl-banking/enq/customer/portfolio/12345`, is matched against the Endpoint's Spring (`@RequestMapping`, `@GetMapping`, …) and JAX-RS (`@Path`, `@GET`, …) mappings, with class and method paths joined. A context-path prefix (`/spl-banking`), `{path}` variables and a query string are allowed for. Each matching Endpoint method is one row, marked **Exact match** or **Matches end of API**. With no API path, every mapping in the Endpoint is a row.
- **Endpoint → API, Controller**: the method with the Endpoint method's own name: for `processSubmitApi()`, the `processSubmitApi` method of the API file and of the Controller file, and only that method's section is shown (*(same name)* in the Flow table). In a file without a method of that name, the calls inside the Endpoint method are followed instead: calls on a field, parameter or variable whose type is the API interface or the Controller class (e.g. `portfolioApi.savePortfolio(…)`), each looked up by name in the API file and in the Controller file. If the Endpoint has no such field, calls to any method those files have. One Endpoint method can lead to several API and Controller methods.
- **Controller → Command, by `@CommandHandler`**: if the Controller method has `@CommandHandler(command = "SubmitApiCommand", validator = "SubmitApiValidator")` (on one line or several), that class is the Command. It is pulled from the same Project and Repository as the Controller, in the Controller's folder with the last `api` folder taken off and `processing/impl` added, as `<command>.java`: for a Controller in `/banking-api/src/main/java/com/api/`, the file `/banking-api/src/main/java/com/processing/impl/SubmitApiCommand.java`. (With no `api` folder in the path, `processing/impl` is just added.) The Command box is filled in with it; the Flow table shows `SubmitApiCommand (@CommandHandler; validator SubmitApiValidator)`, and the Command pane shows that whole class. Annotations inside comments are ignored.
- **Controller → Command, by calls** (no `@CommandHandler`): the same as for the API and Controller, one step further: calls inside those Controller methods on a field or variable of the Command's class (e.g. `command.enquire(…)`, or `new PortfolioCommand(…).execute()`), looked up in the Command file. Without a Controller file, the Endpoint method's calls are used.
- Static calls (`ClassName.method(…)`) count at every step.

After **Pull from Bitbucket**, the results are in sub-tabs, some with a second row of sub-sub-tabs: **Process** (**Diagram**; **Flow**: the table), **Route** (**Flow**: the route flow, with a tab per route when the row has several; **File**: the Route pane with a tab per file; **Processor**), **Endpoint**, and **APIController** (**API**, **Controller**, **Command**). Click a tab or use the arrow keys; the last choices are remembered in the browser. A link to code (a diagram box, a file:line or → link in Route flow) opens the tab that has that code. A tab with nothing pulled for it says so.

The diagram (**Process › Diagram**) draws the whole flow for the API in one picture: a lane per layer (Request, Endpoint, Route, API, Controller, Command; only for the files pulled), a box per method or route entry, and an arrow per call found (hover for the call, e.g. `portfolioApi.savePortfolio()`). The request reads as one chain: Request → Endpoint → its Route → API → Controller → Command. When the Endpoint method has a route, its calls onward are drawn from the Route box (hover to see the Endpoint method they are in). Dotted arrows mean "implemented by" (API → Controller). Arrows that skip a lane run through the gaps between lanes, so they cross no box. The selected row's path is highlighted; click a box to select its row and jump to its code.

Below it, the **Flow** table lists the rows (HTTP, Path, Match, Endpoint, Route, API, Controller, Command). Click a row (or use the arrow keys) to show its methods in the code panes below: each pane shows only the matching method(s), from the comments and annotations above down to the closing `}`, with the declarations and the Endpoint's calls highlighted. **Show whole file** switches a pane to the complete file; **Copy** copies what the pane shows. If no mapping matches the API path, the whole Endpoint file is shown.

## Security

- The server listens on `127.0.0.1` only. The password is held in the page's memory and passed through per request; it is never written to disk or browser storage.
- The API only accepts JSON requests from the StoryZLine page itself, so other websites open in your browser can't use it.
- A pasted file URL must be on the same host as the Bitbucket URL; others are rejected.

## Tests

`npm test`

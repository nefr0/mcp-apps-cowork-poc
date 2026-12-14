import { startApp } from "./bootstrap";
import { createTransport, webConfig } from "./transport/index.js";

const element = document.getElementById("root");
if (!element) throw new Error("index.html has no #root element");
void startApp(element, createTransport(), webConfig.webUrl);

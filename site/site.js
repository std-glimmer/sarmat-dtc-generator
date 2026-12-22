const get = (id) => document.getElementById(id);
const buttons = document.querySelectorAll('.browsers button');
const address = get('copy').querySelector('code');
const feedback = get('copy').querySelector('span');
const prepare = get('prepare').textContent;
const load = get('load').cloneNode(true);
let timer;
function select(button) {
    buttons.forEach((b) => b.setAttribute('aria-pressed', b === button));
    const browser = button.textContent.toLowerCase();
    const firefox = browser === 'firefox';
    address.textContent = firefox ? 'about:debugging#/runtime/this-firefox' : browser + '://extensions';
    feedback.textContent = 'Копировать';
    get('tip').hidden = !firefox;
    get('prepare').textContent = firefox
        ? 'Убедитесь, что у вас Firefox 128 или новее. ZIP распаковывать не нужно.'
        : prepare;
    if (firefox)
        get('load').textContent = 'Нажмите «Загрузить временное дополнение» и выберите скачанный ZIP.';
    else get('load').replaceWith(load.cloneNode(true));
}
buttons.forEach((button) => (button.onclick = () => select(button)));
select(buttons[/Firefox\//.test(navigator.userAgent) ? 2 : /Edg\//.test(navigator.userAgent) ? 1 : 0]);
get('copy').onclick = async () => {
    try {
        await navigator.clipboard.writeText(address.textContent);
        feedback.textContent = 'Скопировано';
    } catch {
        const range = document.createRange();
        range.selectNodeContents(address);
        window.getSelection().removeAllRanges();
        window.getSelection().addRange(range);
        feedback.textContent = 'Ctrl+C';
    }
    clearTimeout(timer);
    timer = setTimeout(() => (feedback.textContent = 'Копировать'), 2400);
};

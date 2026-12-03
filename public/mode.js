// The phone layout follows the device, not the viewport. With "desktop site" on, the layout viewport is ~980px
// wide and a width breakpoint cannot tell a phone from a desktop. This file is a blocking script in <head> so the
// first paint is already in the right mode; app.js re-applies it on resize.
(function () {
  var c = document.documentElement.classList;
  var device = window.matchMedia("(pointer:coarse)").matches || /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent);
  function apply() {
    var mobile = device || window.innerWidth <= 900;
    c.toggle("phone", device);
    c.toggle("mobile", mobile);
    c.toggle("desk", !mobile);
  }
  apply();
  window.addEventListener("resize", apply);
  window.addEventListener("orientationchange", apply);
})();

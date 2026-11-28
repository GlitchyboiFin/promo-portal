// Choose-password page: team members replace their temporary password (or change it later).
(function () {
  "use strict";
  var P = window.Promo;
  var form = document.getElementById("password-form");
  var error = document.getElementById("password-error");
  P.setNav("user");
  requestAnimationFrame(P.ready);
  form.addEventListener("submit", async function (e) {
    e.preventDefault();
    error.hidden = true;
    var password = form.elements.password.value;
    if (password !== form.elements.confirm.value) {
      error.textContent = "The two passwords are different.";
      error.hidden = false;
      return;
    }
    var button = form.querySelector("button");
    button.disabled = true;
    try {
      await P.api("/api/password", { body: { password: password } });
      location.href = "/";
    } catch (err) {
      error.textContent = err.message;
      error.hidden = false;
      button.disabled = false;
    }
  });
})();

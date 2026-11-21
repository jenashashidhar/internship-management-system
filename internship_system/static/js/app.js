/* Internship Desk - frontend interactions */
(function () {
  "use strict";

  // Dismiss flash messages (and auto-hide after 6 seconds)
  document.querySelectorAll(".flash").forEach(function (box) {
    var close = function () { box.remove(); };
    box.querySelector("button").addEventListener("click", close);
    setTimeout(close, 6000);
  });

  // Mobile sidebar
  var menu = document.getElementById("menu-btn"), side = document.getElementById("side");
  if (menu && side) menu.addEventListener("click", function () { side.classList.toggle("open"); });

  // Confirm before important actions
  document.querySelectorAll("[data-confirm]").forEach(function (btn) {
    btn.addEventListener("click", function (e) {
      if (!window.confirm(btn.getAttribute("data-confirm"))) e.preventDefault();
    });
  });

  // Range sliders show their value in the nearby <output>
  document.querySelectorAll("input[data-output]").forEach(function (range) {
    var out = range.closest("label").querySelector("output");
    range.addEventListener("input", function () { out.textContent = range.value; });
  });

  // Skill tag input: stores a comma separated string in the hidden field
  document.querySelectorAll("[data-tags]").forEach(function (box) {
    var hidden = box.querySelector("input[type=hidden]");
    var list = box.querySelector(".tag-list");
    var entry = box.querySelector(".tag-entry");
    var skills = hidden.value.split(",").map(function (s) { return s.trim(); }).filter(Boolean);

    function render() {
      list.innerHTML = "";
      skills.forEach(function (skill, index) {
        var tag = document.createElement("span");
        tag.className = "tag";
        tag.textContent = skill;
        var remove = document.createElement("button");
        remove.type = "button";
        remove.setAttribute("aria-label", "Remove " + skill);
        remove.textContent = "×";
        remove.addEventListener("click", function () { skills.splice(index, 1); render(); });
        tag.appendChild(remove);
        list.appendChild(tag);
      });
      hidden.value = skills.join(", ");
    }
    function add(text) {
      text.split(",").forEach(function (part) {
        var name = part.trim();
        if (name && !skills.some(function (s) { return s.toLowerCase() === name.toLowerCase(); })) skills.push(name);
      });
      entry.value = "";
      render();
    }
    entry.addEventListener("keydown", function (e) {
      if (e.key === "Enter" || e.key === ",") { e.preventDefault(); add(entry.value); }
      else if (e.key === "Backspace" && !entry.value && skills.length) { skills.pop(); render(); }
    });
    entry.addEventListener("blur", function () { if (entry.value.trim()) add(entry.value); });
    render();
  });

  // Live filter on the internship cards while typing (server search still works on submit)
  var search = document.querySelector(".search input[name=q]");
  if (search) {
    search.addEventListener("input", function () {
      var q = search.value.trim().toLowerCase();
      document.querySelectorAll(".card.internship").forEach(function (card) {
        card.hidden = q && card.getAttribute("data-search").indexOf(q) === -1;
      });
    });
  }

  // Notification badge refreshes every 30 seconds
  var badge = document.getElementById("unread-badge");
  if (badge) {
    setInterval(function () {
      fetch("/api/notifications/unread-count", { credentials: "same-origin" })
        .then(function (r) { return r.ok ? r.json() : null; })
        .then(function (data) {
          if (!data) return;
          badge.textContent = data.count;
          badge.hidden = data.count === 0;
        }).catch(function () {});
    }, 30000);
  }
})();

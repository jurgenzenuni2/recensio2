(() => {
  const genreNames = new Map([
    [28, "Action"], [12, "Adventure"], [16, "Animation"], [35, "Comedy"],
    [80, "Crime"], [99, "Documentary"], [18, "Drama"], [10751, "Family"],
    [14, "Fantasy"], [36, "History"], [27, "Horror"], [10402, "Music"],
    [9648, "Mystery"], [10749, "Romance"], [878, "Science Fiction"],
    [10770, "TV Movie"], [53, "Thriller"], [10752, "War"], [37, "Western"],
  ]);
  const mapAnimationFrames = new WeakMap();

  function centerMapViewports() {
    if (!window.matchMedia("(max-width: 640px)").matches) return;
    document.querySelectorAll(".similarity-map-viewport").forEach((viewport) => {
      const map = viewport.querySelector(".similarity-map");
      if (map) viewport.scrollLeft = Math.max(0, (map.scrollWidth - viewport.clientWidth) / 2);
    });
  }

  window.addEventListener("resize", centerMapViewports, { passive: true });

  function svgElement(name, attributes = {}) {
    const element = document.createElementNS("http://www.w3.org/2000/svg", name);
    for (const [key, value] of Object.entries(attributes)) element.setAttribute(key, value);
    return element;
  }

  function sharedGenres(sourceGenres, movieGenres) {
    const shared = [...sourceGenres].filter((id) => movieGenres.has(id));
    const unionSize = new Set([...sourceGenres, ...movieGenres]).size;
    return {
      score: unionSize ? shared.length / unionSize : 0,
      names: shared.map((id) => genreNames.get(id) || "Genre"),
      known: sourceGenres.size > 0 && movieGenres.size > 0,
    };
  }

  function showTooltip(panel, tooltip, point, index, total) {
    tooltip.replaceChildren();

    if (point.movie.poster_url) {
      const poster = document.createElement("img");
      poster.className = "similarity-map-tooltip-poster";
      poster.src = point.movie.poster_url;
      poster.alt = "";
      poster.loading = "lazy";
      tooltip.append(poster);
    }

    const copy = document.createElement("span");
    copy.className = "similarity-map-tooltip-copy";
    const title = document.createElement("strong");
    title.textContent = point.movie.title;
    const facts = document.createElement("span");
    const year = point.movie.release_date ? point.movie.release_date.slice(0, 4) : "Year unknown";
    const rating = Number(point.movie.vote_average);
    facts.textContent = `${year}${rating > 0 ? ` · ★ ${rating.toFixed(1)}` : ""}`;
    const tags = document.createElement("span");
    tags.className = "similarity-map-tooltip-tags";
    tags.textContent = point.names.length ? point.names.join(" · ") : "No shared genre tags";
    const rank = document.createElement("span");
    rank.className = "similarity-map-tooltip-rank";
    rank.textContent = `Result ${index + 1} of ${total}`;
    copy.append(title, facts, tags, rank);
    tooltip.append(copy);
    tooltip.hidden = false;

    const map = panel.querySelector(".similarity-map");
    const pointOnScreen = new DOMPoint(point.screenX, point.screenY)
      .matrixTransform(map.getScreenCTM());
    const panelRect = panel.getBoundingClientRect();
    const width = Math.min(270, panelRect.width - 20);
    tooltip.style.left = `${Math.max(10, Math.min(pointOnScreen.x - panelRect.left + 12, panelRect.width - width - 10))}px`;
    tooltip.style.top = `${Math.max(70, Math.min(pointOnScreen.y - panelRect.top - 65, panelRect.height - 135))}px`;
  }

  function renderMap(panel, items) {
    const previousFrame = mapAnimationFrames.get(panel);
    if (previousFrame) cancelAnimationFrame(previousFrame);
    mapAnimationFrames.delete(panel);

    const previousMap = panel.querySelector(".similarity-map");
    const map = previousMap.cloneNode(false);
    previousMap.replaceWith(map);
    [85, 165, 245].forEach((radius) => {
      map.append(svgElement("circle", {
        class: "similarity-map-ring",
        cx: 500,
        cy: 260,
        r: radius,
      }));
    });
    const links = svgElement("g", { class: "similarity-map-links" });
    const nodes = svgElement("g", { class: "similarity-map-nodes" });
    map.append(links, nodes);
    const sourceNode = svgElement("g", {
      class: "similarity-map-source",
      role: "link",
      tabindex: "0",
    });
    const sourceDot = svgElement("circle", {
      class: "similarity-map-source-dot",
      cx: 500,
      cy: 260,
      r: 8,
    });
    const sourceLabel = svgElement("text", {
      class: "similarity-map-source-label",
      x: 500,
      y: 290,
      "text-anchor": "middle",
    });
    const sourceLinkTitle = svgElement("title");
    sourceNode.append(sourceLinkTitle, sourceDot, sourceLabel);
    map.append(sourceNode);
    const tooltip = panel.querySelector(".similarity-map-tooltip");
    const status = panel.querySelector(".similarity-map-status");
    const sourceTitle = panel.dataset.sourceTitle;
    const mediaType = panel.dataset.mediaType;
    const contentId = panel.dataset.contentId;
    const sourceGenres = new Set(
      (panel.dataset.sourceGenreIds || "").split(",").filter(Boolean).map(Number),
    );
    const rotation = { x: 0.48, y: -0.32 };
    const initialRotation = { ...rotation };
    const points = [];
    let activePoint = null;
    let drag = null;
    let zoom = 1;
    let lastFrameTime = 0;
    let autoRotate = !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    let interactionPaused = false;
    let resumeRotationTimer;
    tooltip.hidden = true;
    sourceLabel.textContent = sourceTitle;
    sourceLinkTitle.textContent = `Open ${sourceTitle} details`;
    sourceNode.setAttribute("aria-label", `Open ${sourceTitle} details`);

    function openSource() {
      if (contentId) window.location.href = `/go/${mediaType}/${contentId}/`;
    }

    sourceNode.addEventListener("click", openSource);
    sourceNode.addEventListener("keydown", (event) => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        openSource();
      }
    });

    status.textContent = items.length ? "" : "No similar titles found yet.";
    const movies = items.map((movie, index) => {
      const movieGenres = new Set(Array.isArray(movie.genre_ids) ? movie.genre_ids : []);
      const genres = sharedGenres(sourceGenres, movieGenres);
      const rank = items.length > 1 ? 1 - index / (items.length - 1) : 1;
      return {
        movie,
        ...genres,
        rank,
        affinity: genres.known ? genres.score * 0.65 + rank * 0.35 : rank,
      };
    });

    movies.forEach((item, index) => {
      const angle = -Math.PI / 2 + (index * Math.PI * 2) / movies.length;
      const radius = 52 + (1 - item.affinity) * 190;
      const point = {
        ...item,
        x: Math.cos(angle) * radius,
        y: Math.sin(angle) * radius,
        z: Math.cos(angle * 2 + 0.7) * radius * 0.38,
      };
      const link = svgElement("line", { class: "similarity-map-link" });
      links.append(link);

      const node = svgElement("g", {
        class: "similarity-map-node",
        role: "link",
        tabindex: "0",
        "aria-label": `${item.movie.title}, ${item.known ? `${item.names.length} shared genres` : "genre tags unavailable"}, result ${index + 1}; open details`,
      });
      const title = svgElement("title");
      const genreText = item.names.length ? item.names.join(", ") : "No shared genres";
      title.textContent = `${item.movie.title} — ${genreText}; result ${index + 1}. Open details.`;
      const dot = svgElement("circle", { class: "similarity-map-node-dot", r: 6 });
      const label = svgElement("text", {
        class: "similarity-map-node-label",
        y: index % 2 === 0 ? -8 : 16,
      });
      label.textContent = item.movie.title.length > 26
        ? `${item.movie.title.slice(0, 23)}...`
        : item.movie.title;
      node.append(title, dot, label);
      node.addEventListener("pointerenter", () => {
        activePoint = point;
        showTooltip(panel, tooltip, point, index, movies.length);
      });
      node.addEventListener("pointerleave", () => {
        activePoint = null;
        tooltip.hidden = true;
      });
      node.addEventListener("focus", () => {
        activePoint = point;
        showTooltip(panel, tooltip, point, index, movies.length);
      });
      node.addEventListener("blur", () => {
        activePoint = null;
        tooltip.hidden = true;
      });
      node.addEventListener("click", () => { window.location.href = item.movie.go_url; });
      node.addEventListener("keydown", (event) => {
        if (event.key === "Enter") {
          window.location.href = item.movie.go_url;
        }
      });

      point.link = link;
      point.node = node;
      point.dot = dot;
      point.label = label;
      point.index = index;
      points.push(point);
      nodes.append(node);
    });

    function project() {
      const center = { x: 500, y: 260 };
      const yawCos = Math.cos(rotation.y);
      const yawSin = Math.sin(rotation.y);
      const pitchCos = Math.cos(rotation.x);
      const pitchSin = Math.sin(rotation.x);
      const focalLength = 780;

      points.forEach((point) => {
        const rotatedX = point.x * yawCos - point.z * yawSin;
        const rotatedZ = point.x * yawSin + point.z * yawCos;
        const rotatedY = point.y * pitchCos - rotatedZ * pitchSin;
        const depth = point.y * pitchSin + rotatedZ * pitchCos;
        const scale = focalLength / (focalLength + depth);
        point.screenX = center.x + rotatedX * scale * zoom;
        point.screenY = center.y + rotatedY * scale * zoom;
        point.scale = scale;

        point.link.setAttribute("x1", center.x);
        point.link.setAttribute("y1", center.y);
        point.link.setAttribute("x2", point.screenX);
        point.link.setAttribute("y2", point.screenY);
        point.link.setAttribute("stroke-width", (0.8 + point.affinity * 2.4).toFixed(2));
        point.link.setAttribute("opacity", String((0.12 + point.affinity * 0.46) * scale));
        point.node.setAttribute("transform", `translate(${point.screenX} ${point.screenY})`);
        point.node.style.opacity = String(Math.max(0.5, Math.min(1, 0.6 + (scale - 0.75) * 0.8)));
        point.dot.setAttribute("r", String((4.5 + point.affinity * 2.5) * scale));
        point.label.setAttribute("font-size", String(11 * scale));
        point.label.setAttribute("x", point.screenX < center.x ? "-12" : "12");
        point.label.setAttribute("text-anchor", point.screenX < center.x ? "end" : "start");
      });

      points.slice().sort((first, second) => second.scale - first.scale)
        .forEach((point) => nodes.append(point.node));

      if (activePoint && !tooltip.hidden) {
        showTooltip(panel, tooltip, activePoint, activePoint.index, points.length);
      }
    }

    function setZoom(nextZoom) {
      zoom = Math.max(0.65, Math.min(1.7, nextZoom));
      project();
    }

    function updateRotationControl() {
      const rotationControl = panel.querySelector("[data-map-rotation]");
      if (!rotationControl) return;
      rotationControl.textContent = autoRotate ? "Pause rotation" : "Resume rotation";
      rotationControl.setAttribute("aria-pressed", String(autoRotate));
    }

    function animate(timestamp) {
      if (!autoRotate || !points.length) {
        mapAnimationFrames.delete(panel);
        return;
      }
      if (!drag && !document.hidden) {
        if (lastFrameTime) rotation.y += (timestamp - lastFrameTime) * 0.000075;
        project();
      }
      lastFrameTime = timestamp;
      mapAnimationFrames.set(panel, requestAnimationFrame(animate));
    }

    function updateRotation() {
      const frame = mapAnimationFrames.get(panel);
      if (frame) cancelAnimationFrame(frame);
      mapAnimationFrames.delete(panel);
      lastFrameTime = 0;
      updateRotationControl();
      if (autoRotate && !interactionPaused && points.length) {
        mapAnimationFrames.set(panel, requestAnimationFrame(animate));
      }
    }

    function pauseForInteraction() {
      window.clearTimeout(resumeRotationTimer);
      interactionPaused = true;
      updateRotation();
    }

    function resumeAfterInteraction() {
      window.clearTimeout(resumeRotationTimer);
      resumeRotationTimer = window.setTimeout(() => {
        interactionPaused = false;
        updateRotation();
      }, 1200);
    }

    map.addEventListener("pointerenter", pauseForInteraction);
    map.addEventListener("pointerleave", resumeAfterInteraction);
    map.addEventListener("focusin", pauseForInteraction);
    map.addEventListener("focusout", (event) => {
      if (!map.contains(event.relatedTarget)) resumeAfterInteraction();
    });

    map.addEventListener("pointerdown", (event) => {
      if (event.target.closest(".similarity-map-node, .similarity-map-source")) return;
      drag = { x: event.clientX, y: event.clientY, pointerId: event.pointerId };
      map.setPointerCapture(event.pointerId);
      map.classList.add("is-dragging");
    });
    map.addEventListener("pointermove", (event) => {
      if (!drag) return;
      rotation.y += (event.clientX - drag.x) * 0.008;
      rotation.x = Math.max(-1.1, Math.min(1.1, rotation.x - (event.clientY - drag.y) * 0.008));
      drag.x = event.clientX;
      drag.y = event.clientY;
      project();
    });
    const stopDrag = () => {
      if (!drag) return;
      if (map.hasPointerCapture(drag.pointerId)) map.releasePointerCapture(drag.pointerId);
      drag = null;
      map.classList.remove("is-dragging");
    };
    map.addEventListener("pointerup", stopDrag);
    map.addEventListener("pointercancel", stopDrag);
    map.addEventListener("wheel", (event) => {
      event.preventDefault();
      setZoom(zoom * (event.deltaY < 0 ? 1.12 : 1 / 1.12));
    }, { passive: false });

    panel.querySelector("[data-map-zoom-in]")?.addEventListener("click", () => {
      setZoom(zoom * 1.2);
    });
    panel.querySelector("[data-map-zoom-out]")?.addEventListener("click", () => {
      setZoom(zoom / 1.2);
    });
    panel.querySelector("[data-map-reset]")?.addEventListener("click", () => {
      zoom = 1;
      rotation.x = initialRotation.x;
      rotation.y = initialRotation.y;
      project();
    });
    panel.querySelector("[data-map-rotation]")?.addEventListener("click", () => {
      autoRotate = !autoRotate;
      updateRotation();
    });

    project();
    updateRotation();
    requestAnimationFrame(centerMapViewports);
  }

  function renderCards(container, items) {
    if (!container) return;
    container.replaceChildren();
    items.forEach((item) => {
      const link = document.createElement("a");
      link.href = item.go_url;
      link.className = "content-card-link";
      link.setAttribute("aria-label", `View ${item.title}`);
      const card = document.createElement("div");
      card.className = "content-card";
      card.dataset.tmdbId = item.tmdb_id;
      card.dataset.mediaType = item.media_type;
      card.dataset.title = item.title;
      if (item.poster_path) card.dataset.posterPath = item.poster_path;
      const poster = document.createElement("img");
      poster.className = "content-poster";
      poster.loading = "lazy";
      poster.alt = item.title || "";
      poster.src = item.poster_url || "";
      card.append(poster);
      link.append(card);
      container.append(link);
    });
  }

  async function loadSimilar(panel, source) {
    panel.dataset.sourceTitle = source.title;
    panel.dataset.sourceGenreIds = (source.genre_ids || []).join(",");
    panel.dataset.contentId = source.tmdb_id;
    renderMap(panel, []);
    const status = panel.querySelector(".similarity-map-status");
    const requestId = Number(panel.dataset.requestId || 0) + 1;
    panel.dataset.requestId = String(requestId);
    status.textContent = "Finding connected titles...";

    try {
      const response = await fetch(`/api/similar/movies/${encodeURIComponent(source.tmdb_id)}/`);
      const data = await response.json();
      if (!response.ok || !data.success) {
        throw new Error(data.error || "Could not load similar titles.");
      }
      if (panel.dataset.requestId !== String(requestId)) return;
      const items = data.items || [];
      renderMap(panel, items);
    } catch {
      if (panel.dataset.requestId === String(requestId)) {
        status.textContent = "Could not load similar titles right now. Please try again later.";
      }
    }
  }

  document.querySelectorAll("[data-similarity-map]:not([data-home-map])").forEach((panel) => {
    const mediaType = panel.dataset.mediaType;
    const contentId = panel.dataset.contentId;
    const cardContainer = document.getElementById(
      mediaType === "movie" ? "similarMovies" : "similarShows",
    );
    const endpoint = `/api/similar/${mediaType === "movie" ? "movies" : "tv"}/${contentId}/`;

    fetch(endpoint)
      .then(async (response) => {
        const data = await response.json();
        if (!response.ok || !data.success) {
          throw new Error(data.error || "Could not load similar titles.");
        }
        return data.items || [];
      })
      .then((items) => {
        renderMap(panel, items);
        renderCards(cardContainer, items);
      })
      .catch(() => {
        panel.querySelector(".similarity-map-status").textContent =
          "Could not load similar titles right now. Please try again later.";
      });
  });

  const searchInput = document.getElementById("homeMovieSearch");
  const suggestions = document.getElementById("homeMovieSuggestions");
  const searchStatus = document.getElementById("homeMovieSearchStatus");
  const randomButton = document.getElementById("randomMovieButton");
  const mapWrapper = document.getElementById("homeSimilarityMap");
  const homeMap = mapWrapper?.querySelector("[data-similarity-map]");

  if (searchInput && suggestions && searchStatus && randomButton && mapWrapper && homeMap) {
    let searchTimer;
    let latestQuery = "";
    let userInteracted = false;

    function closeSuggestions() {
      suggestions.hidden = true;
      searchInput.setAttribute("aria-expanded", "false");
    }

    function selectMovie(movie, shouldScroll = true) {
      searchInput.value = movie.title;
      searchStatus.textContent = "";
      closeSuggestions();
      mapWrapper.hidden = false;
      loadSimilar(homeMap, movie);
      if (shouldScroll) mapWrapper.scrollIntoView({ behavior: "smooth", block: "nearest" });
    }

    function showSuggestions(items) {
      suggestions.replaceChildren();
      items.forEach((movie) => {
        const option = document.createElement("button");
        option.type = "button";
        option.className = "home-movie-suggestion";
        option.setAttribute("role", "option");

        if (movie.poster_url) {
          const poster = document.createElement("img");
          poster.src = movie.poster_url;
          poster.alt = "";
          poster.loading = "lazy";
          option.append(poster);
        }

        const copy = document.createElement("span");
        copy.className = "home-movie-suggestion-copy";
        const title = document.createElement("strong");
        title.textContent = movie.title;
        const year = document.createElement("span");
        year.textContent = movie.release_date
          ? movie.release_date.slice(0, 4)
          : "Release year unknown";
        copy.append(title, year);
        option.append(copy);
        option.addEventListener("click", () => selectMovie(movie));
        suggestions.append(option);
      });
      suggestions.hidden = items.length === 0;
      searchInput.setAttribute("aria-expanded", String(items.length > 0));
    }

    searchInput.addEventListener("input", () => {
      userInteracted = true;
      const query = searchInput.value.trim();
      latestQuery = query;
      window.clearTimeout(searchTimer);
      searchStatus.textContent = "";

      if (query.length < 2) {
        showSuggestions([]);
        return;
      }

      showSuggestions([]);
      searchTimer = window.setTimeout(async () => {
        try {
          const response = await fetch(`/api/movie-search/?query=${encodeURIComponent(query)}`);
          const data = await response.json();
          if (!response.ok || !data.success) {
            throw new Error(data.error || "Could not search movies.");
          }
          if (query !== latestQuery) return;
          showSuggestions(data.items || []);
          if (!data.items?.length) searchStatus.textContent = "No movies found.";
        } catch {
          if (query === latestQuery) {
            showSuggestions([]);
            searchStatus.textContent = "Movie search is unavailable right now. Please try again.";
          }
        }
      }, 250);
    });

    searchInput.addEventListener("keydown", (event) => {
      if (event.key === "Escape") closeSuggestions();
      if (event.key === "Enter" && !suggestions.hidden) {
        const firstSuggestion = suggestions.querySelector(".home-movie-suggestion");
        if (firstSuggestion) {
          event.preventDefault();
          firstSuggestion.click();
        }
      }
    });

    document.addEventListener("pointerdown", (event) => {
      if (!event.target.closest(".home-movie-search-wrap")) closeSuggestions();
    });

    async function chooseRandomMovie(isInitial = false) {
      randomButton.disabled = true;
      searchStatus.textContent = isInitial
        ? "Starting your map with a random movie..."
        : "Picking a movie...";
      try {
        const currentMovieId = homeMap.dataset.contentId;
        const exclude = currentMovieId
          ? `?exclude=${encodeURIComponent(currentMovieId)}`
          : "";
        const response = await fetch(`/api/random-movie/${exclude}`);
        const data = await response.json();
        if (!response.ok || !data.success) {
          throw new Error(data.error || "Could not choose a movie.");
        }
        if (!isInitial || !userInteracted) selectMovie(data.item, !isInitial);
      } catch {
        if (!isInitial || !userInteracted) {
          searchStatus.textContent = "Could not pick a movie right now. Please try again.";
        }
      } finally {
        randomButton.disabled = false;
      }
    }

    randomButton.addEventListener("click", () => chooseRandomMovie());
    chooseRandomMovie(true);
  }
})();

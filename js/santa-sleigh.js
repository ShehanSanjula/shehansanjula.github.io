/* Christmas Season | Animated Santa Sleigh & Galloping Reindeer 🎅🦌✨ */
(function () {
    'use strict';

    if (window.__santaSleighInitialized) return;
    window.__santaSleighInitialized = true;

    // Respect user reduced-motion accessibility preference
    if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
        return;
    }

    // Configuration
    var CONFIG = {
        totalWidth: 1240,       // Logical width of sleigh + 3 reindeer team
        flightDuration: 11000,  // ms to cross from offscreen left to offscreen right
        initialDelay: 650,      // ms wait after load before first flight
        repeatInterval: 2000,   // ms pause between continuous flights (~2s)
        maxParticles: 360,      // Cap for smooth 60fps performance
        gallopSpeed: 13.5,      // rad/s (~2.15 gallop cycles per second)
        sparkleColors: ['#ff1744', '#00c853', '#ff1744', '#00c853', '#ffb300']
    };

    var canvas = null;
    var ctx = null;
    var viewW = window.innerWidth;
    var viewH = window.innerHeight;
    var dpr = Math.min(window.devicePixelRatio || 1, 2);

    var state = {
        running: false,
        flightActive: false,
        flightElapsed: 0,
        lastTimestamp: 0,
        rafId: null,
        repeatTimer: null,
        smoothedPitch: 0,
        emitAccumulator: 0,
        particles: []
    };

    // Reindeer team definitions (back -> middle -> lead)
    var REINDEER_TEAM = [
        { x: 525, y: -64, phase: 0.0, scale: 0.96, isLead: false },
        { x: 785, y: -74, phase: 2.15, scale: 0.98, isLead: false },
        { x: 1050, y: -84, phase: 4.3, scale: 1.02, isLead: true }
    ];

    function getScale() {
        if (viewW >= 1200) return 0.285;
        if (viewW >= 900) return 0.24;
        return 0.195;
    }

    function ensureCanvas() {
        if (canvas && document.body.contains(canvas)) return;
        canvas = document.getElementById('santa-sleigh-canvas');
        if (!canvas) {
            canvas = document.createElement('canvas');
            canvas.id = 'santa-sleigh-canvas';
            canvas.setAttribute('role', 'img');
            canvas.setAttribute('aria-label', "Santa's sleigh and three galloping reindeer crossing the screen");
            canvas.style.position = 'fixed';
            canvas.style.top = '0';
            canvas.style.left = '0';
            canvas.style.width = '100vw';
            canvas.style.height = '100vh';
            canvas.style.pointerEvents = 'none';
            canvas.style.userSelect = 'none';
            canvas.style.zIndex = '9999';
            document.body.appendChild(canvas);
        }
        ctx = canvas.getContext('2d');
        resizeCanvas();
    }

    function resizeCanvas() {
        viewW = window.innerWidth;
        viewH = window.innerHeight;
        dpr = Math.min(window.devicePixelRatio || 1, 2);
        if (!canvas || !ctx) return;
        canvas.width = Math.floor(viewW * dpr);
        canvas.height = Math.floor(viewH * dpr);
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }

    // Compute vertical clearance above the bottom-left Christmas tree (if present)
    function getTreeBounds() {
        var tree = document.getElementById('xmas-tree');
        if (tree) {
            var rect = tree.getBoundingClientRect();
            if (rect.width > 0 && rect.height > 0) {
                return { top: rect.top, right: rect.right };
            }
        }
        return { top: viewH - 100, right: 100 };
    }

    // Smooth quintic interpolation (0 -> 1 with zero slope & curvature at both ends)
    function smootherstep(t) {
        var u = Math.max(0, Math.min(1, t));
        return u * u * u * (u * (u * 6 - 15) + 10);
    }

    // Evaluate vertical position along the flight path:
    // starts smoothly above the left Christmas tree, swoops down once clear,
    // then glides along the bottom wave and lifts off at the right edge.
    function computeFlightY(progress, x, treeBounds) {
        var wave =
            Math.sin(progress * Math.PI * 3.2) * 0.016 +
            Math.sin(progress * Math.PI * 6.4 + 0.8) * 0.005;
        var rightLift = Math.pow(Math.max(0, (progress - 0.72) / 0.28), 2) * 0.048;
        var normalY = viewH * (0.948 + wave - rightLift);

        // Keep entire sleigh + reindeer cleanly above the Christmas tree until rear runner clears it
        var descentStartX = treeBounds.right - 12;
        var descentEndX = descentStartX + 310;
        var treeWeight = 1 - smootherstep((x - descentStartX) / (descentEndX - descentStartX));

        // 28px above tree top gives clean air gap for hooves & sparkle trail
        var treeClearY = Math.min(normalY, treeBounds.top - 28 + Math.sin(progress * Math.PI * 3.2) * 4);

        return normalY * (1 - treeWeight) + treeClearY * treeWeight;
    }

    // Smooth undulating wave trajectory across the bottom edge of the viewport
    function getFlightPosition(progress, scale) {
        var startX = -(CONFIG.totalWidth * scale) - 60;
        var endX = viewW + 90;
        var dx = endX - startX;
        var x = startX + dx * progress;

        var treeBounds = getTreeBounds();
        var y = computeFlightY(progress, x, treeBounds);

        // Numerical tangent slope for natural pitch through the swoop, wave, and right lift-off
        var eps = 0.002;
        var p0 = Math.max(0, progress - eps);
        var p1 = Math.min(1, progress + eps);
        var x0 = startX + dx * p0;
        var x1 = startX + dx * p1;
        var y0 = computeFlightY(p0, x0, treeBounds);
        var y1 = computeFlightY(p1, x1, treeBounds);
        var targetPitch = Math.atan2(y1 - y0, x1 - x0) * 0.42;

        return { x: x, y: y, targetPitch: targetPitch };
    }

    // Transform a point from team-local coordinates into viewport coordinates
    function localToWorld(lx, ly, originX, originY, scale, pitch) {
        var cosP = Math.cos(pitch);
        var sinP = Math.sin(pitch);
        var sx = lx * scale;
        var sy = ly * scale;
        return {
            x: originX + sx * cosP - sy * sinP,
            y: originY + sx * sinP + sy * cosP
        };
    }

    // Helper: draw a tapered organic limb segment from (x0, y0) to (x1, y1)
    function traceTaperedLimb(c, x0, y0, x1, y1, r0, r1) {
        var dx = x1 - x0;
        var dy = y1 - y0;
        var len = Math.hypot(dx, dy) || 1;
        var nx = -dy / len;
        var ny = dx / len;

        c.beginPath();
        c.moveTo(x0 + nx * r0, y0 + ny * r0);
        c.lineTo(x1 + nx * r1, y1 + ny * r1);
        c.arc(x1, y1, r1, Math.atan2(ny, nx), Math.atan2(-ny, -nx), true);
        c.lineTo(x0 - nx * r0, y0 - ny * r0);
        c.arc(x0, y0, r0, Math.atan2(-ny, -nx), Math.atan2(ny, nx), true);
        c.closePath();
    }

    // Helper: draw cloven reindeer hoof at the end of the lower leg
    function traceHoof(c, x, y, angle) {
        c.save();
        c.translate(x, y);
        c.rotate(angle);
        c.beginPath();
        c.moveTo(-4, -3);
        c.lineTo(7, -2);
        c.lineTo(9, 4);
        c.lineTo(-4, 4);
        c.closePath();
        c.restore();
    }

    // Compute animated kinematics for one reindeer
    function computeReindeerPose(cfg, timeSec) {
        var p = timeSec * CONFIG.gallopSpeed + cfg.phase;
        var bobY = -Math.sin(p) * 15;
        var bodyPitch = Math.cos(p) * 0.16 - 0.05;
        var headNod = Math.sin(p - 0.55) * 0.075;
        var tailFlick = Math.sin(p * 2 + 0.4) * 0.25;

        // Rotary gallop limb angles (radians relative to straight down = +PI/2)
        // Front legs: reach far forward on stretch, fold cleanly backward under chest on tuck
        function frontLeg(ph) {
            var s = Math.sin(ph);
            var upperAngle = Math.PI * 0.5 - 0.15 - s * 0.85; // forward when s > 0
            // Knee folds backward (increasing angle) strongly when sweeping back/tucked
            var fold = Math.max(0, -Math.cos(ph - 0.35)) * 1.15 + 0.12;
            var lowerAngle = upperAngle + fold;
            return { upperAngle: upperAngle, lowerAngle: lowerAngle };
        }

        // Hind legs: opposite phase; kick gracefully far back on leap, tuck smoothly forward
        function hindLeg(ph) {
            var s = Math.sin(ph);
            var upperAngle = Math.PI * 0.5 + 0.12 + s * 0.72; // kicks back when s > 0
            // Slight natural hock angle: unfolds smoothly straighter on full kick-back
            var bend = Math.max(0, -s) * 0.52 + 0.14;
            var lowerAngle = upperAngle - bend;
            return { upperAngle: upperAngle, lowerAngle: lowerAngle };
        }

        return {
            p: p,
            cx: cfg.x,
            cy: cfg.y + bobY,
            scale: cfg.scale,
            isLead: cfg.isLead,
            bodyPitch: bodyPitch,
            headNod: headNod,
            tailFlick: tailFlick,
            frontNear: frontLeg(p),
            frontFar: frontLeg(p + 0.58),
            hindNear: hindLeg(p + Math.PI),
            hindFar: hindLeg(p + Math.PI + 0.58)
        };
    }

    // Trace and paint a single articulated galloping reindeer.
    // mode === 'outline' paints thick white silhouette perimeter + drop shadow;
    // mode === 'fill' paints seamless crimson gradient interior with zero joint seams.
    function drawReindeer(c, pose, mode, fillStyle, hoofCollector) {
        c.save();
        c.translate(pose.cx, pose.cy);
        c.scale(pose.scale, pose.scale);
        c.rotate(pose.bodyPitch);

        var isOutline = mode === 'outline';
        var outlineW = 10;

        function paintClosed() {
            if (isOutline) {
                c.lineWidth = outlineW;
                c.strokeStyle = 'rgba(255, 255, 255, 0.94)';
                c.fillStyle = 'rgba(255, 255, 255, 0.94)';
                c.stroke();
                c.fill();
            } else {
                c.fillStyle = fillStyle;
                c.fill();
            }
        }

        function paintStroke(width) {
            c.beginPath();
            if (isOutline) {
                c.lineWidth = width + outlineW;
                c.strokeStyle = 'rgba(255, 255, 255, 0.94)';
            } else {
                c.lineWidth = width;
                c.strokeStyle = fillStyle;
            }
        }

        function drawLeg(sx, sy, leg, uLen, lLen, rHip, rKnee, rAnkle, recordHoof) {
            var kx = sx + Math.cos(leg.upperAngle) * uLen;
            var ky = sy + Math.sin(leg.upperAngle) * uLen;
            var hx = kx + Math.cos(leg.lowerAngle) * lLen;
            var hy = ky + Math.sin(leg.lowerAngle) * lLen;

            traceTaperedLimb(c, sx, sy, kx, ky, rHip, rKnee);
            paintClosed();

            traceTaperedLimb(c, kx, ky, hx, hy, rKnee * 0.92, rAnkle);
            paintClosed();

            traceHoof(c, hx, hy, leg.lowerAngle - Math.PI * 0.5);
            paintClosed();

            if (recordHoof && hoofCollector) {
                // Transform hoof local coords back to team-local space
                var cosB = Math.cos(pose.bodyPitch);
                var sinB = Math.sin(pose.bodyPitch);
                hoofCollector.push({
                    x: pose.cx + (hx * cosB - hy * sinB) * pose.scale,
                    y: pose.cy + (hx * sinB + hy * cosB) * pose.scale
                });
            }
        }

        // Far-side legs
        drawLeg(-50, 2, pose.hindFar, 42, 42, 11, 5.2, 3.0, false);
        drawLeg(38, 6, pose.frontFar, 38, 40, 9.5, 4.8, 2.9, false);

        // Muscular Torso (streamlined leaping stag silhouette)
        c.beginPath();
        c.moveTo(-58, -14); // Upper rump
        c.bezierCurveTo(-30, -24, 6, -15, 34, -22); // Arched back to withers
        c.bezierCurveTo(54, -24, 60, -4, 52, 12);   // Deep noble chest
        c.bezierCurveTo(36, 22, 6, 15, -18, 17);    // Athletic tucked belly
        c.bezierCurveTo(-40, 20, -64, 15, -67, 2);  // Rounded haunch
        c.bezierCurveTo(-70, -6, -66, -12, -58, -14);
        c.closePath();
        paintClosed();

        // Perky Deer Tail
        c.save();
        c.translate(-64, -10);
        c.rotate(pose.tailFlick);
        c.beginPath();
        c.moveTo(0, 0);
        c.quadraticCurveTo(-18, -14, -22, -24);
        c.quadraticCurveTo(-8, -22, 2, -6);
        c.closePath();
        paintClosed();
        c.restore();

        // Near-side legs (collect hooves for sparkle trail)
        drawLeg(-48, 4, pose.hindNear, 43, 43, 12, 5.4, 3.1, true);
        drawLeg(40, 8, pose.frontNear, 39, 41, 10, 5.0, 3.0, true);

        // Neck, Head, Ears & Branching Antlers (with subtle dynamic gallop nod)
        c.save();
        c.translate(36, -14);
        c.rotate(pose.headNod);

        // Sweeping graceful neck (fuller proud chest base tapering into sleek throat)
        c.beginPath();
        c.moveTo(-14, -6);
        c.bezierCurveTo(6, -26, 20, -44, 34, -56);
        c.lineTo(48, -44);
        c.bezierCurveTo(36, -22, 28, -2, 18, 18);
        c.closePath();
        paintClosed();

        // Refined Deer Head & Tapered Muzzle (forward-leaping noble profile)
        c.beginPath();
        c.moveTo(31, -55);
        c.bezierCurveTo(38, -68, 54, -68, 68, -61); // Forehead & nose bridge
        c.bezierCurveTo(79, -56, 83, -49, 78, -44); // Muzzle tip
        c.bezierCurveTo(69, -40, 56, -41, 45, -43); // Jawline
        c.bezierCurveTo(37, -45, 31, -48, 31, -55);
        c.closePath();
        paintClosed();

        // Alert Leaf-Shaped Ear (swept aerodynamically back)
        c.beginPath();
        c.moveTo(34, -60);
        c.quadraticCurveTo(18, -72, 11, -80);
        c.quadraticCurveTo(26, -77, 40, -64);
        c.closePath();
        paintClosed();

        // Aerodynamic Swept-Back Branching Antlers (sleek leaping stag rack)
        function drawAntlerRack(ox, oy, sc) {
            c.save();
            c.translate(ox, oy);
            c.scale(sc, sc);

            // Swept-back main beam curving gracefully backward then tipping up
            paintStroke(4.2);
            c.moveTo(0, 0);
            c.bezierCurveTo(-18, -12, -32, -28, -24, -48);
            c.stroke();

            // Upper sweeping crown tip
            paintStroke(3.2);
            c.moveTo(-24, -36);
            c.quadraticCurveTo(-34, -46, -42, -50);
            c.stroke();

            // Forward brow tine
            paintStroke(3.2);
            c.moveTo(-8, -9);
            c.quadraticCurveTo(4, -22, 14, -24);
            c.stroke();

            // Mid upward-forward tine
            paintStroke(3.2);
            c.moveTo(-18, -22);
            c.quadraticCurveTo(-8, -36, 2, -44);
            c.stroke();

            // Upper forward fork
            paintStroke(2.8);
            c.moveTo(-25, -38);
            c.quadraticCurveTo(-16, -50, -10, -56);
            c.stroke();

            c.restore();
        }

        drawAntlerRack(40, -61, 0.84);
        drawAntlerRack(45, -63, 0.98);

        c.restore(); // end neck/head
        c.restore(); // end reindeer
    }

    // Compute collar attachment point (in team-local space) for the reins
    function getReindeerCollarPoint(pose) {
        var lx = 44;
        var ly = -24;
        var cosB = Math.cos(pose.bodyPitch);
        var sinB = Math.sin(pose.bodyPitch);
        return {
            x: pose.cx + (lx * cosB - ly * sinB) * pose.scale,
            y: pose.cy + (lx * sinB + ly * cosB) * pose.scale
        };
    }

    // Trace and paint Santa Claus, gift sack, and ornate curved-runner sleigh.
    function drawSleighAndSanta(c, timeSec, mode, fillStyle) {
        var isOutline = mode === 'outline';
        var outlineW = 10;
        var capFlutter = Math.sin(timeSec * 8.5) * 4.5;
        var santaBob = Math.sin(timeSec * 6.0) * 1.8;

        function paintClosed() {
            if (isOutline) {
                c.lineWidth = outlineW;
                c.strokeStyle = 'rgba(255, 255, 255, 0.94)';
                c.fillStyle = 'rgba(255, 255, 255, 0.94)';
                c.stroke();
                c.fill();
            } else {
                c.fillStyle = fillStyle;
                c.fill();
            }
        }

        function paintStroke(width) {
            c.beginPath();
            if (isOutline) {
                c.lineWidth = width + outlineW;
                c.strokeStyle = 'rgba(255, 255, 255, 0.94)';
            } else {
                c.lineWidth = width;
                c.strokeStyle = fillStyle;
            }
        }

        // 1. Curved Sleigh Runner & Front Scroll Curl
        paintStroke(8.5);
        c.moveTo(16, -4);
        c.quadraticCurveTo(30, 2, 54, 0);
        c.lineTo(248, 0);
        c.bezierCurveTo(294, 0, 326, -18, 336, -50);
        c.bezierCurveTo(342, -70, 324, -84, 308, -74);
        c.bezierCurveTo(298, -68, 302, -54, 314, -56);
        c.stroke();

        // Rear curved runner tail flourish
        paintStroke(6.5);
        c.moveTo(22, -2);
        c.quadraticCurveTo(6, -10, 12, -22);
        c.stroke();

        // 2. Decorative Runner Struts (connecting runner to sleigh hull)
        paintStroke(7.5);
        c.moveTo(82, -1);
        c.quadraticCurveTo(76, -18, 92, -34);
        c.stroke();

        paintStroke(7.5);
        c.moveTo(168, -1);
        c.quadraticCurveTo(174, -18, 166, -34);
        c.stroke();

        paintStroke(7.5);
        c.moveTo(244, -1);
        c.quadraticCurveTo(252, -20, 238, -38);
        c.stroke();

        // 3. Overflowing Gift Sack & Wrapped Present tucked behind Santa
        c.beginPath();
        c.moveTo(60, -90);
        c.bezierCurveTo(44, -124, 58, -162, 86, -168);
        c.bezierCurveTo(92, -181, 110, -183, 116, -167); // Cinched cloth sack tie & ruffle
        c.bezierCurveTo(138, -162, 150, -134, 144, -94);
        c.closePath();
        paintClosed();

        // Tilted wrapped gift box with festive ribbon bow peeking out of the sack
        c.save();
        c.translate(124, -148);
        c.rotate(0.22);
        c.beginPath();
        c.rect(-15, -15, 30, 30);
        c.closePath();
        paintClosed();
        c.beginPath();
        c.ellipse(-6, -19, 7, 4, -0.35, 0, Math.PI * 2);
        c.ellipse(6, -19, 7, 4, 0.35, 0, Math.PI * 2);
        paintClosed();
        c.restore();

        // 4. Santa Claus (seated joyfully, leaning slightly forward holding reins)
        c.save();
        c.translate(0, santaBob);

        // Santa's plump torso & coat
        c.beginPath();
        c.moveTo(140, -86);
        c.bezierCurveTo(136, -128, 156, -156, 186, -158);
        c.bezierCurveTo(212, -160, 228, -138, 224, -104);
        c.lineTo(220, -82);
        c.closePath();
        paintClosed();

        // Santa's head
        c.beginPath();
        c.arc(196, -172, 20, 0, Math.PI * 2);
        c.closePath();
        paintClosed();

        // Iconic flowing Santa beard
        c.beginPath();
        c.moveTo(192, -168);
        c.bezierCurveTo(214, -168, 228, -156, 226, -138);
        c.bezierCurveTo(222, -122, 204, -118, 192, -128);
        c.bezierCurveTo(186, -136, 184, -154, 192, -168);
        c.closePath();
        paintClosed();

        // Floppy Santa Hat streaming back in the breeze + animated pom-pom
        c.beginPath();
        c.moveTo(214, -182);                                         // Forehead front brim
        c.bezierCurveTo(204, -214, 174, -216, 144, -186 + capFlutter); // Tall windswept crown to drooping tail
        c.bezierCurveTo(156, -176 + capFlutter * 0.6, 168, -180, 176, -174); // Underside of tail back to head
        c.closePath();
        paintClosed();

        // Hat pom-pom
        c.beginPath();
        c.arc(139, -183 + capFlutter, 8.5, 0, Math.PI * 2);
        c.closePath();
        paintClosed();

        // Outstretched arm & mitten gripping the reins
        traceTaperedLimb(c, 206, -138, 260, -128, 12, 8);
        paintClosed();
        c.beginPath();
        c.arc(266, -127, 9.5, 0, Math.PI * 2);
        c.closePath();
        paintClosed();

        c.restore(); // end santaBob

        // 5. Ornate Curved Sleigh Hull (drawn over lower Santa & sack for crisp sleigh rim)
        c.beginPath();
        c.moveTo(56, -30);                                  // Rear keel
        c.bezierCurveTo(32, -48, 22, -96, 28, -132);        // Sweeping tall backrest
        c.bezierCurveTo(30, -144, 46, -148, 52, -134);      // Backrest scroll crest
        c.bezierCurveTo(56, -118, 72, -96, 114, -92);       // Rear rim dipping toward seat
        c.bezierCurveTo(162, -88, 204, -84, 240, -104);     // Rising front dash curve
        c.bezierCurveTo(264, -118, 284, -126, 298, -118);   // Bowed front dashboard lip
        c.bezierCurveTo(304, -112, 298, -100, 288, -98);    // Front lip return curl
        c.bezierCurveTo(276, -74, 266, -46, 246, -32);      // Curved prow down to keel
        c.quadraticCurveTo(152, -26, 56, -30);              // Smooth hull belly
        c.closePath();
        paintClosed();
    }

    // Subtle interior festive details painted after Pass 2 so silhouette reads extra crisp
    function drawSleighHighlights(c, timeSec, poses) {
        var santaBob = Math.sin(timeSec * 6.0) * 1.8;

        // Delicate gold-tinted white filigree trim along sleigh side & runner
        c.save();
        c.strokeStyle = 'rgba(255, 255, 255, 0.55)';
        c.lineWidth = 3.2;
        c.lineCap = 'round';
        c.beginPath();
        c.moveTo(46, -118);
        c.bezierCurveTo(64, -88, 124, -76, 186, -76);
        c.bezierCurveTo(234, -76, 266, -94, 286, -108);
        c.stroke();

        // Subtle sleigh side scrollwork accent
        c.strokeStyle = 'rgba(255, 240, 200, 0.45)';
        c.lineWidth = 2.6;
        c.beginPath();
        c.moveTo(86, -54);
        c.bezierCurveTo(130, -68, 190, -40, 232, -60);
        c.stroke();

        // Subtle contour separating Santa's back from the overflowing gift sack
        c.strokeStyle = 'rgba(255, 255, 255, 0.42)';
        c.lineWidth = 2.6;
        c.beginPath();
        c.moveTo(146, -94);
        c.bezierCurveTo(140, -122, 148, -144, 162, -154);
        c.stroke();

        // Subtle white pom-pom & hat brim highlight
        var capFlutter = Math.sin(timeSec * 8.5) * 4.5;
        c.fillStyle = 'rgba(255, 255, 255, 0.82)';
        c.beginPath();
        c.arc(139, -183 + santaBob + capFlutter, 5.4, 0, Math.PI * 2);
        c.fill();

        // Reins connecting Santa's mitten to all three reindeer collars
        var handX = 267;
        var handY = -127 + santaBob;
        var c0 = getReindeerCollarPoint(poses[0]);
        var c1 = getReindeerCollarPoint(poses[1]);
        var c2 = getReindeerCollarPoint(poses[2]);

        function drawReinPair(strokeColor, width) {
            c.strokeStyle = strokeColor;
            c.lineWidth = width;
            // Upper rein line with graceful festive catenary curve
            c.beginPath();
            c.moveTo(handX, handY - 2);
            c.quadraticCurveTo((handX + c0.x) * 0.5, Math.max(handY, c0.y) + 34, c0.x, c0.y - 3);
            c.quadraticCurveTo((c0.x + c1.x) * 0.5, Math.max(c0.y, c1.y) + 22, c1.x, c1.y - 3);
            c.quadraticCurveTo((c1.x + c2.x) * 0.5, Math.max(c1.y, c2.y) + 20, c2.x, c2.y - 3);
            c.stroke();

            // Lower harness trace line
            c.beginPath();
            c.moveTo(272, -88);
            c.quadraticCurveTo((272 + c0.x) * 0.5, c0.y + 40, c0.x - 4, c0.y + 8);
            c.quadraticCurveTo((c0.x + c1.x) * 0.5, c1.y + 28, c1.x - 4, c1.y + 8);
            c.quadraticCurveTo((c1.x + c2.x) * 0.5, c2.y + 26, c2.x - 4, c2.y + 8);
            c.stroke();
        }

        // Crisp white-haloed crimson reins
        drawReinPair('rgba(255, 255, 255, 0.78)', 5.0);
        drawReinPair('#d32f2f', 2.4);

        // Festive jingle-bell collar accents on each reindeer neck
        var collars = [c0, c1, c2];
        for (var ci = 0; ci < collars.length; ci++) {
            c.fillStyle = '#ffd54f';
            c.strokeStyle = 'rgba(255, 255, 255, 0.85)';
            c.lineWidth = 1.8;
            c.beginPath();
            c.arc(collars[ci].x, collars[ci].y + 2, 4.2, 0, Math.PI * 2);
            c.fill();
            c.stroke();
        }

        // Subtle warm Rudolph nose glow on the lead reindeer
        var lead = poses[poses.length - 1];
        c.save();
        c.translate(lead.cx, lead.cy);
        c.scale(lead.scale, lead.scale);
        c.rotate(lead.bodyPitch);
        c.translate(36, -14);
        c.rotate(lead.headNod);
        var pulse = 0.75 + 0.25 * Math.sin(timeSec * 10);
        var glow = c.createRadialGradient(80, -48, 1, 80, -48, 17);
        glow.addColorStop(0, 'rgba(255, 235, 238, ' + (0.95 * pulse) + ')');
        glow.addColorStop(0.35, 'rgba(255, 23, 68, ' + (0.78 * pulse) + ')');
        glow.addColorStop(1, 'rgba(255, 23, 68, 0)');
        c.fillStyle = glow;
        c.beginPath();
        c.arc(80, -48, 17, 0, Math.PI * 2);
        c.fill();
        c.restore();

        c.restore();
    }

    // Spawn twinkling festive sparkle particles at world-space emitter anchors
    function emitSparkles(anchors, dt) {
        if (!anchors.length) return;
        state.emitAccumulator += dt * 185; // Lush festive sparkle ribbon across all 9 anchors
        var count = Math.floor(state.emitAccumulator);
        state.emitAccumulator -= count;

        for (var i = 0; i < count; i++) {
            if (state.particles.length >= CONFIG.maxParticles) break;
            var anchor = anchors[Math.floor(Math.random() * anchors.length)];
            var color = CONFIG.sparkleColors[Math.floor(Math.random() * CONFIG.sparkleColors.length)];
            var kindRoll = Math.random();
            var kind = kindRoll < 0.50 ? 'star4' : (kindRoll < 0.78 ? 'star8' : 'dot');

            state.particles.push({
                x: anchor.x + (Math.random() - 0.5) * 16,
                y: anchor.y + (Math.random() - 0.5) * 12,
                vx: -20 - Math.random() * 48,
                vy: -12 + Math.random() * 34,
                size: kind === 'dot' ? (1.8 + Math.random() * 2.4) : (3.6 + Math.random() * 5.6),
                rotation: Math.random() * Math.PI * 2,
                rotSpeed: (Math.random() - 0.5) * 3.8,
                twinklePhase: Math.random() * Math.PI * 2,
                twinkleSpeed: 6 + Math.random() * 8,
                life: 1.0,
                decay: 0.44 + Math.random() * 0.42,
                color: color,
                kind: kind
            });
        }
    }

    function drawStar(c, points, outerR, innerR) {
        c.beginPath();
        var step = Math.PI / points;
        for (var i = 0; i < points * 2; i++) {
            var r = (i % 2 === 0) ? outerR : innerR;
            var a = i * step - Math.PI * 0.5;
            var px = Math.cos(a) * r;
            var py = Math.sin(a) * r;
            if (i === 0) c.moveTo(px, py);
            else c.lineTo(px, py);
        }
        c.closePath();
    }

    function updateAndDrawParticles(c, dt) {
        for (var i = state.particles.length - 1; i >= 0; i--) {
            var p = state.particles[i];
            p.x += p.vx * dt;
            p.y += p.vy * dt;
            p.vy += 12 * dt; // subtle gravity flutter
            p.vx *= Math.pow(0.96, dt * 60);
            p.rotation += p.rotSpeed * dt;
            p.twinklePhase += p.twinkleSpeed * dt;
            p.life -= p.decay * dt;

            if (p.life <= 0) {
                state.particles.splice(i, 1);
                continue;
            }

            var twinkle = 0.65 + 0.35 * Math.sin(p.twinklePhase);
            var alpha = Math.max(0, Math.min(1, p.life * twinkle));
            var sz = p.size * (0.55 + 0.45 * p.life);

            c.save();
            c.globalAlpha = alpha;
            c.translate(p.x, p.y);
            c.rotate(p.rotation);

            if (p.kind === 'dot') {
                c.fillStyle = p.color;
                c.beginPath();
                c.arc(0, 0, sz, 0, Math.PI * 2);
                c.fill();
                c.fillStyle = '#ffffff';
                c.beginPath();
                c.arc(0, 0, sz * 0.45, 0, Math.PI * 2);
                c.fill();
            } else {
                var pts = p.kind === 'star8' ? 8 : 4;
                var innerRatio = pts === 8 ? 0.34 : 0.28;
                c.fillStyle = p.color;
                drawStar(c, pts, sz, sz * innerRatio);
                c.fill();

                // Crisp bright white center spark
                c.fillStyle = '#ffffff';
                drawStar(c, pts, sz * 0.52, sz * innerRatio * 0.52);
                c.fill();
            }
            c.restore();
        }
    }

    function renderFrame(timestamp) {
        if (!state.running) return;
        if (!state.lastTimestamp) state.lastTimestamp = timestamp;
        var dt = Math.min((timestamp - state.lastTimestamp) / 1000, 0.05);
        state.lastTimestamp = timestamp;

        ctx.clearRect(0, 0, viewW, viewH);

        // Draw sparkle trail behind the sleigh & reindeer
        updateAndDrawParticles(ctx, dt);

        if (state.flightActive) {
            state.flightElapsed += dt * 1000;
            var progress = Math.min(1, state.flightElapsed / CONFIG.flightDuration);
            var scale = getScale();
            var pos = getFlightPosition(progress, scale);

            // Smooth pitch transitions
            var smoothFactor = 1 - Math.exp(-8 * dt);
            state.smoothedPitch += (pos.targetPitch - state.smoothedPitch) * smoothFactor;

            var timeSec = state.flightElapsed / 1000;
            var poses = [];
            for (var i = 0; i < REINDEER_TEAM.length; i++) {
                poses.push(computeReindeerPose(REINDEER_TEAM[i], timeSec));
            }

            var localHooves = [];

            ctx.save();
            ctx.translate(pos.x, pos.y);
            ctx.rotate(state.smoothedPitch);
            ctx.scale(scale, scale);
            ctx.lineJoin = 'round';
            ctx.lineCap = 'round';

            // Unified festive crimson gradient across the full sleigh + reindeer team
            var grad = ctx.createLinearGradient(0, 0, CONFIG.totalWidth, 0);
            grad.addColorStop(0.0, '#9e0014');
            grad.addColorStop(0.32, '#c62828');
            grad.addColorStop(0.68, '#e51937');
            grad.addColorStop(1.0, '#b71c1c');

            // PASS 1: Unified crisp white outer rim + subtle drop shadow (no interior seams!)
            ctx.save();
            ctx.shadowColor = 'rgba(0, 0, 0, 0.28)';
            ctx.shadowBlur = 12;
            ctx.shadowOffsetX = 0;
            ctx.shadowOffsetY = 4;
            drawSleighAndSanta(ctx, timeSec, 'outline', grad);
            for (var j = 0; j < poses.length; j++) {
                drawReindeer(ctx, poses[j], 'outline', grad, null);
            }
            ctx.restore();

            // PASS 2: Seamless crimson gradient silhouette fill
            drawSleighAndSanta(ctx, timeSec, 'fill', grad);
            for (var k = 0; k < poses.length; k++) {
                drawReindeer(ctx, poses[k], 'fill', grad, localHooves);
            }

            // PASS 3: Reins, delicate sleigh trim highlights & warm Rudolph nose glow
            drawSleighHighlights(ctx, timeSec, poses);

            ctx.restore();

            // Collect 9 world-space emitter anchors (3 sleigh runner anchors + 6 near reindeer hooves)
            var localAnchors = [
                { x: 32, y: -2 },
                { x: 145, y: 0 },
                { x: 268, y: -4 }
            ].concat(localHooves);

            var worldAnchors = [];
            for (var a = 0; a < localAnchors.length; a++) {
                var wp = localToWorld(
                    localAnchors[a].x,
                    localAnchors[a].y,
                    pos.x,
                    pos.y,
                    scale,
                    state.smoothedPitch
                );
                if (wp.x >= -40 && wp.x <= viewW + 40) {
                    worldAnchors.push(wp);
                }
            }
            emitSparkles(worldAnchors, dt);

            if (progress >= 1) {
                state.flightActive = false;
            }
        }

        // Continue animating until flight finishes and all trailing sparkles fade out
        if (state.flightActive || state.particles.length > 0) {
            state.rafId = window.requestAnimationFrame(renderFrame);
        } else {
            ctx.clearRect(0, 0, viewW, viewH);
            state.running = false;
            state.rafId = null;
            scheduleNextFlight();
        }
    }

    function clearRepeatTimer() {
        if (state.repeatTimer) {
            clearTimeout(state.repeatTimer);
            state.repeatTimer = null;
        }
    }

    function scheduleNextFlight() {
        clearRepeatTimer();
        state.repeatTimer = setTimeout(function () {
            if (document.hidden) {
                scheduleNextFlight();
                return;
            }
            // Respect site's desktop-only rule if viewport was resized to mobile
            if (window.innerWidth <= 768) {
                scheduleNextFlight();
                return;
            }
            startFlight();
        }, CONFIG.repeatInterval);
    }

    function startFlight() {
        clearRepeatTimer();
        ensureCanvas();
        state.flightActive = true;
        state.flightElapsed = 0;
        state.smoothedPitch = 0;
        state.emitAccumulator = 0;
        state.lastTimestamp = 0;

        if (!state.running) {
            state.running = true;
            state.rafId = window.requestAnimationFrame(renderFrame);
        }
    }

    // Use addEventListener so we never clobber white-particles.js's window.onresize
    window.addEventListener('resize', resizeCanvas);

    // Pause cleanly when browser tab is hidden to avoid background CPU usage
    document.addEventListener('visibilitychange', function () {
        if (document.hidden) {
            state.lastTimestamp = 0;
        }
    });

    // Public replay hooks (matches ?santa=1, window.replaySanta(), and 'run-santa' event)
    window.replaySanta = startFlight;
    window.addEventListener('run-santa', startFlight);

    // Launch initial crossing after short settle delay
    setTimeout(function () {
        if (!document.hidden && window.innerWidth > 768) {
            startFlight();
        } else {
            scheduleNextFlight();
        }
    }, CONFIG.initialDelay);
})();
/* end of Christmas Season | Animated Santa Sleigh 🎅🦌✨ */
